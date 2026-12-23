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
  for (let i = 0; i < 60; i++) assert.ok(insert(String(i)));
  assert.equal(insert("over"), undefined);
  db.exec("UPDATE usage SET cost=1000 WHERE id='1'");
  assert.ok(insert("settled"));
  assert.equal(insert("over"), undefined);
  assert.ok(insert("january", "2027-01"));
  assert.equal(bill({ input_tokens: 1000, output_tokens: 1000 }), 5250);
  assert.equal(bill(), limits.hold);
  assert.ok(bill({ input_tokens: 400000, output_tokens: 6200 }) <= limits.hold);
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
  assert.throws(() => validate({ ...s, notes: Array(129).fill(s.notes[0]) }));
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
