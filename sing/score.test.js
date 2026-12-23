import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { bill, limits, reserve, opticalGuide } from "./worker.js";
import { validate, example, seconds } from "./score.js";
import { staffHints } from "./optical.js";

test("shared monthly cap reserves before a request, settles, and resets per KST month", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  const stmt = db.prepare(reserve);
  const insert = (id, month = "2026-12") =>
    stmt.get({
      "?1": id,
      "?2": month,
      "?3": id,
      "?4": 1,
      "?5": limits.hold,
      "?6": limits.budget,
    });
  for (let i = 0; i < Math.floor(limits.budget / limits.hold); i++)
    assert.ok(insert(String(i)));
  assert.equal(insert("over"), undefined);
  db.exec("UPDATE usage SET cost=0 WHERE id='1'");
  assert.ok(insert("settled"));
  assert.equal(insert("over"), undefined);
  assert.ok(insert("january", "2027-01"));
  assert.equal(bill({ input_tokens: 1000, output_tokens: 1000 }), 48000);
  assert.equal(bill(), limits.hold);
  assert.ok(bill({ input_tokens: 40000, output_tokens: 16000 }) <= limits.hold);
  db.close();
});
test("rests cannot start a melisma, score limits and lyrics are enforced", () => {
  const s = example();
  assert.equal(seconds(s), (32 * 60) / 104);
  s.notes[0].lyric = "-";
  s.notes[1].lyric = "<img>";
  validate(s);
  assert.equal(s.notes[0].lyric, "라");
  assert.equal(s.notes[1].lyric, "라");
  assert.throws(() => validate({ ...s, notes: Array(321).fill(s.notes[0]) }));
  assert.throws(() => validate({ ...s, meter: "4/4 <" }));
  assert.throws(() =>
    validate({ ...s, notes: [{ midi: 69, beats: Infinity }] }),
  );
});
test("bottom treble line is E4, ledger below is C4", () => {
  assert.match(
    opticalGuide("[[0,2,3,2,1,0,-1,-2]]"),
    /64,67,69,67,65,64,62,60/,
  );
  const width = 320,
    height = 120,
    data = new Uint8Array(width * height * 4).fill(255);
  const point = (x, y) => (data[4 * (y * width + x) + 1] = 0);
  for (let y = 30; y <= 70; y += 10)
    for (let x = 0; x < width; x++) point(x, y);
  for (const [cx, cy] of [
    [80, 70],
    [150, 60],
    [220, 55],
  ]) {
    for (let x = -6; x <= 6; x++)
      for (let y = -5; y <= 5; y++)
        if ((x / 6) ** 2 + (y / 5) ** 2 <= 1) point(cx + x, cy + y);
    for (let dy = 0; dy < 30; dy++) point(cx + 6, cy - dy);
  }
  assert.deepEqual(
    staffHints({ canvas: { width, height }, getImageData: () => ({ data }) }),
    [[0, 2, 3]],
  );
});
import { unfold } from "./transcribe.js";
test("first ending sustains across systems and is skipped on the second pass", () => {
  const bar = (midi, lyric, ticks = 48) => ({
    line: 1,
    events: [{ midi, lyric, ticks }],
  });
  const raw = {
    title: "test",
    meter: "4/4",
    bpm: 120,
    repeatStart: 2,
    firstEnding: 3,
    repeatEnd: 4,
    secondEnding: 5,
    bars: [
      bar(0, ""),
      bar(64, "솔"),
      bar(60, "달"),
      { ...bar(60, "+"), line: 2 },
      bar(67, "빛"),
    ],
  };
  const score = unfold(raw);
  assert.deepEqual(
    score.notes.map((n) => [n.midi, n.beats]),
    [
      [0, 4],
      [64, 4],
      [60, 8],
      [64, 4],
      [67, 4],
    ],
  );
  assert.equal(score.warning, "");
  assert.equal(seconds(score), 12);
  assert.match(unfold({ ...raw, repeatEnd: 99 }).warning, /반복/);
  assert.match(unfold({ ...raw, bars: [bar(70, "별", 36)] }).warning, /박자/);
});
test("a full page with an intro and 160 events survives the former 90 second cutoff", () => {
  const s = unfold({
    meter: "4/4",
    bpm: 96,
    bars: Array.from({ length: 40 }, () => ({
      events: Array.from({ length: 4 }, () => ({
        midi: 64,
        ticks: 12,
        lyric: "라",
      })),
    })),
  });
  assert.equal(seconds(s), 100);
  assert.equal(s.notes.length, 160);
});
test("a two-syllable exclamation keeps both attacks on one beat", () => {
  const s = unfold({
    meter: "4/4",
    bpm: 120,
    bars: [
      {
        line: 1,
        events: [
          { midi: 70, ticks: 12, lyric: "야호!" },
          { midi: 0, ticks: 36, lyric: "" },
        ],
      },
    ],
  });
  assert.deepEqual(
    s.notes.map((n) => [n.lyric.trim(), n.beats]),
    [
      ["야", 0.5],
      ["호", 0.5],
      ["", 3],
    ],
  );
  assert.equal(seconds(s), 2);
});
