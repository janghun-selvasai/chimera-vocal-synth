import test from "node:test";
import assert from "node:assert/strict";
import { signature, spelling, splitBars, harmonize, chord } from "./music.js";
import { arrangement, mix, lead } from "./accompaniment.js";
import { unfold } from "./transcribe.js";
import { validate, seconds } from "./score.js";
const score = () =>
  unfold({
    title: "봄",
    meter: "4/4",
    bpm: 100,
    fifths: -2,
    bars: [
      {
        line: 1,
        chord: "Bb",
        events: [
          { midi: 0, ticks: 24, lyric: "" },
          { midi: 70, ticks: 24, lyric: "봄" },
        ],
      },
      {
        line: 2,
        chord: "Eb",
        events: [
          { midi: 70, ticks: 12, lyric: "+" },
          { midi: 75, ticks: 36, lyric: "날" },
        ],
      },
      { line: 2, chord: "F", events: [{ midi: 0, ticks: 48, lyric: "" }] },
    ],
  });
test("two flats retain Bb/Eb spelling across registers, natural cancellation and octave boundaries", () => {
  assert.deepEqual(signature(-2), [6, 2]);
  assert.equal(spelling(70, -2).name, "B♭4");
  assert.equal(spelling(63, -2).name, "E♭4");
  assert.equal(spelling(71, -2).key, -1);
  assert.equal(spelling(71, -2).alt, 0);
  assert.equal(spelling(61, 2).name, "C♯4");
  assert.equal(spelling(59, -7).name, "C♭4");
  assert.equal(spelling(60, 7).name, "B♯3");
});
test("ties cross barlines in print without duplicating the syllable or altering the PCM clock", () => {
  const s = validate(score()),
    bars = splitBars(s);
  assert.deepEqual(
    bars.map((b) => b.used),
    [4, 4, 4],
  );
  assert.equal(bars[0].parts[1].to, true);
  assert.equal(bars[1].parts[0].from, true);
  assert.equal(bars[1].parts[0].lyric, "");
  assert.equal(s.notes[1].beats, 3);
  assert.deepEqual(
    harmonize(s).map((c) => c.name),
    ["B♭", "E♭", "F"],
  );
  assert.deepEqual(
    harmonize({ ...s, chords: ["Bb", "", "F"] }).map((c) => c.name),
    ["B♭", "B♭", "F"],
  );
  assert.equal(chord('<svg onload="x">'), null);
  assert.equal(seconds(s), 7.2);
});
test("accompaniment keeps time through leading rests and empty measures, and follows transposition", () => {
  const s = score();
  const events = arrangement(s, 0, "piano");
  const changed = arrangement(s, 2, "piano");
  const bass = events.filter((n) => n.kind === "bass");
  assert.equal(bass[0].note, 46);
  assert.equal(changed[0].note, 36);
  assert.deepEqual(
    bass.map((n) => Math.round((n.t - lead) * 100)),
    [0, 120, 240, 360, 480, 600],
  );
  assert.ok(events.every((n) => n.t >= lead && n.t < seconds(s) + lead));
  assert.equal(
    arrangement(s, 0, "groove").filter((n) => n.kind === "kick").length,
    6,
  );
  assert.equal(
    arrangement({ ...s, bpm: 120 }, 0, "piano").filter(
      (n) => n.kind === "bass",
    )[1].t,
    lead + 1,
  );
});
test("pickup and alternate endings keep their printed chords and bar lengths", () => {
  const b = (chord, ticks = 48) => ({
    chord,
    events: [{ midi: 65, lyric: "라", ticks }],
  });
  const s = unfold({
    bpm: 90,
    meter: "4/4",
    repeatStart: 2,
    firstEnding: 3,
    repeatEnd: 3,
    secondEnding: 4,
    bars: [b("C", 12), b("F"), b("Dm"), b("G7")],
  });
  assert.deepEqual(
    splitBars(s).map((b) => b.used),
    [1, 4, 4, 4, 4],
  );
  assert.deepEqual(s.chords, ["C", "F", "Dm", "F", "G7"]);
});
test("mix is bounded, disabling backing keeps original samples untouched", () => {
  const samples = new Float32Array(4800).fill(0.8);
  const bed = new Float32Array(4800).fill(0.7);
  assert.equal(mix({ samples }, bed, 0), samples);
  assert.equal(mix({ samples }, null, 82), samples);
  const mixed = mix({ samples }, bed, 100);
  assert.ok(Math.max(...mixed) <= 0.981);
  assert.ok(Math.abs(samples[0] - 0.8) < 1e-6);
});

import { fixWebmDuration } from "./record.js";
test("the duration header preserves the unknown length markers on every WebM cluster", async () => {
  const start = Buffer.from(
    "1853806701ffffffffffffff1549a966872ad7b1830f4240",
    "hex",
  );
  const groups = Buffer.from(
    "1f43b67501ffffffffffffffe781001f43b67501ffffffffffffffe7812a",
    "hex",
  );
  const video = new Blob([start, groups], { type: "video/webm" });
  const fixed = await fixWebmDuration(video, 900);
  const bytes = Buffer.from(await fixed.arrayBuffer());
  assert.equal(bytes.readDoubleBE(start.length + 3), 900);
  assert.deepEqual(bytes.subarray(-groups.length), groups);
  assert.equal(await fixWebmDuration(fixed, 900), fixed);
});
