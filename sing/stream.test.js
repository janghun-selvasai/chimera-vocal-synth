import test from "node:test";
import assert from "node:assert/strict";
import { StreamPlayer } from "./stream.js";
import { sections } from "./sections.js";
import { backing, mix } from "./accompaniment.js";
import { example, seconds } from "./score.js";

function clock() {
  const calls = [];
  return {
    currentTime: 0,
    calls,
    resume() {},
    createBuffer(_, count) {
      return {
        count,
        copyToChannel(data) {
          assert.equal(data.length, count);
          this.first = data[0];
        },
      };
    },
    createBufferSource() {
      return {
        connect() {},
        disconnect() {},
        stop() {
          this.stopped = true;
        },
        start(t) {
          this.t = t;
          calls.push(this);
        },
      };
    },
  };
}
test("stream starts before the tail exists and schedules through a partial final buffer", () => {
  const p = new StreamPlayer(),
    a = new Float32Array(100001);
  p.ctx = clock();
  let ended = 0;
  p.onended = () => ended++;
  p.play();
  p.push(a, 12000);
  assert.equal(p.nodes.size, 0);
  p.push(a, 48000);
  assert.equal(p.nodes.size, 4);
  p.push(a, a.length);
  const calls = p.ctx.calls;
  let pos = 0;
  for (const n of calls) {
    assert.equal(n.t, calls[0].t + pos / p.rate);
    pos += n.buffer.count;
    n.onended();
  }
  assert.equal(pos, a.length);
  assert.equal(ended, 1);
});
test("underrun holds the pose, seeking past ready audio waits, pause and reset cancel old nodes", () => {
  const p = new StreamPlayer(),
    a = Float32Array.from({ length: 192000 }, (_, i) => i);
  p.ctx = clock();
  p.play();
  p.push(a, 48000);
  p.ctx.currentTime = 3;
  assert.equal(p.currentTime, 1);
  p.push(a, 96000);
  assert.equal(p.ctx.calls[4].buffer.first, 48000);
  assert.ok(p.ctx.calls[4].t > 3);
  p.currentTime = 3;
  assert.ok(p.ctx.calls.every((n) => n.stopped && !n.onended));
  assert.equal(p.waiting, true);
  p.push(a, a.length);
  assert.equal(p.ctx.calls[8].buffer.first, 144000);
  p.pause();
  const held = p.currentTime;
  p.ctx.currentTime = 8;
  assert.equal(p.currentTime, held);
  p.play();
  p.reset();
  assert.equal(p.nodes.size, 0);
  assert.equal(p.currentTime, 0);
});
test("incremental backing and vocals match a single full mix, including drum tails", () => {
  const score = example();
  const take = { rate: 48000, samples: new Float32Array(160000).fill(0.86) };
  const render = backing(score, 0, "groove", take);
  let chunked;
  for (let i = 0; i < take.samples.length; i += 7777) {
    const end = Math.min(take.samples.length, i + 7777);
    chunked = mix(take, render(end), 100, chunked, i, end);
  }
  const bed = backing(score, 0, "groove", take)(take.samples.length);
  assert.ok(bed.some((n) => n));
  assert.deepEqual(chunked, mix(take, bed, 100));
});
test("long scores split at breaths with only one lead and tail; melismas stay together", () => {
  const score = example();
  score.notes = Array(19).fill(score.notes).flat();
  const length = Math.ceil((seconds(score) + 0.48) * 48000);
  const parts = Array.from(sections(score, length));
  assert.ok(parts.length > 2);
  assert.equal(parts.at(-1).end, length);
  assert.deepEqual(
    parts.flatMap((p) => p.notes),
    score.notes,
  );
  for (const [i, p] of parts.entries()) {
    assert.equal(p.start, i ? parts[i - 1].end : 0);
    if (i) assert.equal(parts[i - 1].notes.at(-1).midi, 0);
  }
  score.notes = Array.from({ length: 300 }, (_, i) => ({
    midi: 60,
    beats: 0.5,
    lyric: i % 3 ? "-" : "라",
  }));
  for (const p of sections(score, length)) assert.equal(p.notes[0].lyric, "라");
});
test("preview stops at a non-block boundary during streaming and normal playback can resume", () => {
  const p = new StreamPlayer(),
    samples = Float32Array.from({ length: 100000 }, (_, i) => i);
  p.ctx = clock();
  let endings = 0;
  p.onended = () => {
    endings++;
    p.pause();
  };
  p.currentTime = 0.5;
  p.play(51321);
  p.push(samples, 30000);
  assert.equal(p.nodes.size, 0);
  p.push(samples, 61000);
  const calls = p.ctx.calls;
  assert.equal(calls[0].buffer.first, 24000);
  assert.equal(calls.at(-1).buffer.first + calls.at(-1).buffer.count, 51321);
  p.ctx.currentTime = 4;
  for (const n of calls) n.onended();
  assert.equal(endings, 1);
  p.push(samples, samples.length);
  p.play();
  assert.equal(calls.at(-1).buffer.first + calls.at(-1).buffer.count, 100000);
});
