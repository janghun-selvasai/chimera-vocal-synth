import test from "node:test";
import assert from "node:assert/strict";
import { clockText, parseClock, cutRange } from "./clip.js";
import { framePlan } from "./video.js";

test("clock accepts seconds and m:ss to hundredths, rejects malformed times", () => {
  for (const t of ["1:05.25", "65.25", " 65,25 "])
    assert.equal(parseClock(t), 6525);
  for (const t of ["", "1:60", "-1", "1.234", "5:", "2:00abc"])
    assert.ok(Number.isNaN(parseClock(t)));
  for (const cs of [0, 1, 999, 6000, 6152, 36000])
    assert.equal(parseClock(clockText(cs)), cs);
});

test("full export includes a partial last hundredth and invalid ranges cannot export", () => {
  assert.deepEqual(cutRange(0, 101, 48001, 48000), {
    from: 0,
    to: 48001,
    suffix: "",
  });
  assert.equal(cutRange(80, 101, 48001, 48000).to, 48001);
  for (const pair of [
    [-1, 10],
    [10, 10],
    [12, 11],
    [0, 102],
    [0, NaN],
  ])
    assert.equal(cutRange(...pair, 48001, 48000), null);
});

test("video clock starts at zero and ends at the same exclusive PCM index as WAV", () => {
  const { from, to, suffix } = cutRange(1235, 1455, 1000000, 48000);
  assert.equal(from, 592800);
  assert.equal(to - from, 105600);
  assert.ok(suffix && !suffix.includes(":"));
  const frames = [...framePlan(to - from, 48000)];
  assert.equal(frames.length, 53);
  assert.equal(frames[0].time, 0);
  assert.equal(
    Math.round((frames.at(-1).time + frames.at(-1).duration) * 48000) + from,
    to,
  );
});
