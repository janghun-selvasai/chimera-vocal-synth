import assert from "node:assert/strict";
import test from "node:test";
import { arrangement, lead } from "./accompaniment.js";
import { validate, seconds, isVocal, example } from "./score.js";
import { unfold } from "./transcribe.js";
import { sections } from "./sections.js";

test("untexted intro and interlude stay in time without singing filler or dropping a printed 라", () => {
  const s = unfold({
    bpm: 120,
    meter: "4/4",
    bars: [
      {
        events: [
          { midi: 84, ticks: 24, lyric: "" },
          { midi: 83, ticks: 24, lyric: "" },
        ],
      },
      {
        events: [
          { midi: 65, ticks: 12, lyric: "라" },
          { midi: 67, ticks: 12, lyric: "-" },
          { midi: 82, ticks: 12, lyric: "" },
          { midi: 64, ticks: 12, lyric: "봄" },
        ],
      },
    ],
  });
  assert.equal(seconds(s), 4);
  assert.deepEqual(
    s.notes.filter(isVocal).map((n) => n.lyric),
    ["라", "-", "봄"],
  );
  const events = arrangement(s, -2, "piano").filter((e) => e.note >= 80);
  assert.deepEqual(
    events.map((e) => [e.note, e.t, e.length]),
    [
      [82, lead, 1],
      [81, lead + 1, 1],
      [80, lead + 3, 0.5],
    ],
  );
});
test("an instrumental pitch or rest breaks vowel continuation", () => {
  const s = validate({
    ...example(),
    notes: ["", "-", "가", "-", "", "-", "라"].map((lyric) => ({
      midi: 70,
      beats: 1,
      lyric,
    })),
  });
  assert.deepEqual(
    s.notes.map((n) => n.lyric),
    ["", "", "가", "-", "", "", "라"],
  );
});
test("long instrumental introductions never create standalone empty vocal render jobs", () => {
  const s = validate({
    ...example(),
    notes: Array.from({ length: 240 }, (_, i) => ({
      midi: 60,
      beats: 0.5,
      lyric: i < 210 ? "" : "가",
    })),
  });
  const chunks = Array.from(
    sections(s, Math.ceil((seconds(s) + 0.48) * 48000)),
  );
  assert.ok(chunks.every((c) => c.notes.some(isVocal)));
  assert.deepEqual(
    chunks.flatMap((c) => c.notes),
    s.notes,
  );
});
