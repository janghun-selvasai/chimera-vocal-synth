import test from "node:test";
import assert from "node:assert/strict";
import { readVector, vectorScore } from "./vector.js";
import { PageQueue } from "./pages.js";
import { arrangement } from "./accompaniment.js";
import { seconds, joinPages } from "./score.js";

// One artificial held note, with the clef origin on G4 and a two-unit step.
// This tests PDF.js operator geometry without embedding a user's PDF.
function fixture({
  changes = false,
  head = "ϖ",
  octave = false,
  omitLine = false,
} = {}) {
  const OPS = {
    beginText: 1,
    setFont: 2,
    setLeadingMoveText: 3,
    showText: 4,
    constructPath: 5,
  };
  const ops = { fnArray: [], argsArray: [] };
  function add(k, ...args) {
    ops.fnArray.push(k);
    ops.argsArray.push(args);
  }
  function glyph(s, x, y, size = 16) {
    add(1);
    add(2, "test", size);
    add(3, x, y);
    add(4, [{ unicode: s }]);
  }
  function line(x, y, u, v) {
    add(5, 20, [[0, x, y, 1, u, v]]);
  }
  glyph("%", 8, 104);
  glyph("α", 20, 108);
  glyph("β", 28, 108);
  glyph("q = 90", 5, 160, 8);
  for (let i = 0; i < 5; i++)
    if (!omitLine || i !== 2) line(0, 100 + 4 * i, 160, 100 + 4 * i);
  line(160, 116, 160, 100);
  if (octave) {
    glyph("◊", 45, 86);
    line(55, 89, 158, 89);
  }
  if (changes) {
    glyph("E", 74, 128, 9);
    glyph("α", 79, 128, 9);
    glyph("m", 82, 128, 9);
    glyph("B", 120, 128, 9);
    glyph("˙", 120, 110);
  }
  glyph(head, 80, 108);
  glyph("아", 80, 74, 9);
  return readVector(ops, OPS);
}
test("PDF geometry retains key, real lyric, metronome and 8vb without changing printed height", () => {
  const score = vectorScore([fixture({ octave: true })]);
  assert.equal(score.bpm, 90);
  assert.equal(score.fifths, -1);
  assert.deepEqual(score.notes, [
    { midi: 58, lyric: "아", beats: 4, lower: true },
  ]);
  assert.equal(vectorScore([fixture()]).notes[0].midi, 70);
});
test("missing staff lines, unknown glyphs and short bars stay on the image path", () => {
  for (const option of [{ head: "˙" }, { head: "?" }, { omitLine: true }])
    assert.equal(fixture(option), null);
});
test("combine the printed measures before resolving cross-page endings; deleting a page recomputes the order", async () => {
  const bar = (chord, flags = {}) => ({
    ...fixture().bars[0],
    chord,
    ...flags,
  });
  const q = new PageQueue();
  q.pages = [
    {
      vector: {
        ...fixture(),
        bars: [
          bar("F"),
          bar("G", { repeatStart: true }),
          bar("A", { ending: 1 }),
        ],
      },
    },
    {
      vector: {
        ...fixture(),
        bpm: undefined,
        bars: [bar("B", { repeatEnd: true }), bar("C", { ending: 2 })],
      },
    },
  ];
  assert.equal(q.pending, 0);
  const joined = await q.analyze(
    () => assert.fail("paid analysis"),
    () => {},
  );
  assert.deepEqual(joined.chords, ["F", "G", "A", "B", "G", "C"]);
  assert.equal(seconds(joined), 16);
  q.remove(0);
  const partial = await q.analyze();
  assert.equal(partial.chords.length, 2);
  assert.match(partial.warning, /반복/);
});
test("tied instrumental lead does not move a lower chord attack or add filler", () => {
  const page = fixture();
  page.bars[0].events[0].lyric = "";
  page.bars.push({
    events: [{ midi: 70, ticks: 48, lyric: "+", extra: [58] }],
  });
  const s = vectorScore([page]);
  assert.equal(s.notes.length, 1);
  const events = arrangement(s, 0, "printed");
  assert.equal(events.length, 2);
  assert.ok(
    Math.abs(events.find((e) => e.note === 58).t - (0.32 + (4 * 60) / 90)) <
      1e-6,
  );
});
test("printed harmony continues under lyrics and follows mid-bar symbols across pages", () => {
  const page = vectorScore([fixture({ head: "˙", changes: true })]);
  assert.deepEqual(page.chords, ["E♭m"]);
  assert.deepEqual(page.changes, [[{ offset: 2, name: "B" }]]);
  const both = joinPages([page, page]);
  assert.deepEqual(both.changes, [...page.changes, ...page.changes]);
  const only = arrangement(both, 0, "printed");
  assert.deepEqual(arrangement(both, 0, "off"), []);
  const all = arrangement(both, 0, "chords");
  assert.deepEqual(
    all.filter((n) => n.kind === "piano"),
    only,
  );
  const bed = all.filter((n) => n.kind === "sustain");
  assert.equal(bed.length, 12);
  assert.deepEqual(
    bed.slice(0, 3).map((n) => n.note % 12),
    [3, 6, 10],
  );
  assert.ok(Math.abs(bed[3].t - bed[0].t - 120 / page.bpm) < 1e-6);
  assert.equal(bed[3].note % 12, 11);
  assert.deepEqual(
    arrangement({ ...both, chords: [], changes: [] }, 0, "chords"),
    only,
  );
});
