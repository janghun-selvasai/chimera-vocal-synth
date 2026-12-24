import test from "node:test";
import assert from "node:assert/strict";
import { expressionScore, shapeBreath, expressionGain } from "./expression.js";

const score = (lyrics, beats = 0.5) => ({
  bpm: 60,
  notes: lyrics.map((lyric) => ({ lyric, beats, midi: 60 })),
});

test("spacing and particles guide emphasis without changing the score", () => {
  for (const space of ["", " "]) {
    const input = score(["별", "빛", "이" + space, "밝", "아", "요"]);
    const copy = structuredClone(input);
    const { notes } = expressionScore(input);
    assert.deepEqual(input, copy);
    assert.deepEqual(
      notes.map(({ drive, ...n }) => n),
      copy.notes,
    );
    const d = notes.map((n) => n.drive);
    assert.ok(d[0] > d[2] && d[3] > d[2] && d[3] > d[4] && d[3] > d[5]);
  }
  // Word-internal 이 is not a particle when the user marks the boundary.
  const { notes } = expressionScore(score(["네", "이", "름 ", "불", "러"]));
  assert.ok(notes[1].drive > -0.1);
});

test("a short gap keeps one sentence, a breath or ending resets it", () => {
  const input = score(["달", "", "빛"]);
  const { notes } = expressionScore(input);
  assert.ok(notes[0].drive !== undefined && notes[2].drive !== undefined);
  assert.equal(notes[1].drive, undefined);
  input.notes[1].beats = 1;
  assert.ok(expressionScore(input).notes.every((n) => n.drive === undefined));
  assert.ok(
    expressionScore(score(["요", "", "빛"])).notes.every(
      (n) => n.drive === undefined,
    ),
  );
});

test("one broad lift inside a phrase and less stress on dense syllables", () => {
  const lyrics = Array(9).fill("빛");
  const slow = expressionScore(score(lyrics)).notes;
  const fast = expressionScore(score(lyrics, 0.1)).notes;
  assert.ok(slow[4].drive > slow[2].drive && slow[4].drive > slow[6].drive);
  assert.ok(slow[4].drive > fast[4].drive && slow[8].drive < slow[0].drive);
});

test("a bound noun before 있다 or 없다 stays light, a word starting with 수 does not", () => {
  for (const gap of ["", " "])
    for (const verb of ["있", "없"]) {
      const { notes } = expressionScore(
        score(["볼" + gap, "수" + gap, verb, "어", "요"]),
      );
      assert.ok(notes[1].drive < 0 && notes[1].drive < notes[0].drive);
      assert.ok(notes[0].drive > notes[2].drive);
    }
  const word = expressionScore(score(["볼 ", "수", "박"]));
  assert.ok(word.notes[1].drive > 0);
});

function partAt(t) {
  return {
    segments: [0, 0.2, 0.4].map((offset) => ({
      kind: "vowel",
      t0: t + offset,
      t1: t + offset + 0.2,
    })),
    gestures: [{ label: "breath", t0: t, t1: t + 0.58 }],
  };
}
test("a held syllable keeps a single pressure target and respects breath limits", () => {
  const { notes } = expressionScore(score(["빛", "-", "은"]));
  assert.equal(notes[0].drive, notes[1].drive);
  const part = partAt(1),
    curve = [];
  shapeBreath(part, notes, curve);
  const [breath, attack, ending] = part.gestures;
  assert.equal(part.gestures.length, 3);
  assert.ok(attack.targets.breath > 1 && ending.targets.breath < 1);
  for (const g of [attack, ending]) {
    assert.ok(
      g.t0 - g.rampIn >= breath.t0 - 1e-9 &&
        g.t1 + g.rampOut <= breath.t1 + 1e-9,
    );
    assert.ok(g.t1 >= g.t0 && g.rampOut >= 0);
  }
  shapeBreath(partAt(1.63), notes, curve);
  assert.ok(
    curve.every(
      (p, i) => Number.isFinite(p.gain) && (!i || p.time > curve[i - 1].time),
    ),
  );
  assert.equal(curve[0].gain, 1);
  assert.equal(curve.at(-1).gain, 1);
});

test("streaming, repeated progress and whole-buffer dynamics agree, with neutral gaps", () => {
  const { notes } = expressionScore(score(["하", "늘", "은"]));
  const curve = [];
  for (const t of [1, 3]) shapeBreath(partAt(t), notes, curve);
  const a = new Float32Array(4000).fill(0.4),
    b = a.slice();
  expressionGain(curve, 1000)(a, a.length);
  const apply = expressionGain(curve, 1000);
  for (const until of [50, 955, 1150, 1150, 1600, 2500, 3700, 4000])
    apply(b, until);
  assert.deepEqual(a, b);
  assert.ok(a.every(Number.isFinite));
  for (const i of [1, 900, 1900, 2800, 3800])
    assert.equal(a[i], Math.fround(0.4));
  assert.ok(a[1500] < a[1900]);
  const silent = new Float32Array(4000);
  expressionGain(curve, 1000)(silent, 4000);
  assert.ok(silent.every((x) => x === 0));
});
