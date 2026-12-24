import test from "node:test";
import assert from "node:assert/strict";
import { prepareArticulation, fitArticulation } from "./articulation.js";
import { singable } from "./phrasing.js";

function note(beats, onset = "n", coda = "") {
  return {
    beats,
    syl: singable(
      { onset: [{ ipa: onset }], coda: coda ? [{ ipa: coda }] : [] },
      false,
    ),
  };
}
test("same time budget across tempi, gradual response within one phrase", () => {
  const notes = [0.18, 0.24, 0.32, 0.4, 1].map((b) => note(b));
  const weights = prepareArticulation(notes, 120);
  assert.deepEqual(
    weights,
    prepareArticulation(
      notes.map((n) => note(n.beats / 2)),
      60,
    ),
  );
  assert.equal(weights[0], 1);
  assert.ok(
    weights[0] > weights[1] && weights[1] > weights[2] && weights[2] > 0,
  );
  assert.deepEqual(weights.slice(3), [0, 0]);
  assert.deepEqual(
    notes.map((n) => n.beats),
    [0.18, 0.24, 0.32, 0.4, 1],
  );
});
test("ordinary eighths and held vowels on several notes keep the original plan", () => {
  const notes = [note(0.5), note(0.5), note(0.125), note(0.125)];
  notes[3].syl = singable(notes[2].syl, true);
  const original = structuredClone(notes);
  const weights = prepareArticulation(notes, 136);
  assert.deepEqual(weights, [0, 0, 0, 0]);
  assert.deepEqual(notes, original);
  const part = { gestures: [{ label: "breath", rampIn: 0.04 }] };
  const unchanged = structuredClone(part);
  fitArticulation(part, weights, notes);
  assert.deepEqual(part, unchanged);
});
test("before a quick syllable keep more room for complex onsets, taps and codas", () => {
  const n = [
    note(0.25),
    note(0.25, "k", "n"),
    note(0.25),
    note(0.25, "ɾ"),
    note(0.25),
    note(0.25),
  ];
  n[4].syl.onset.push({ ipa: "w" });
  n[5].syl.onsetShare = 0.3;
  prepareArticulation(n, 136);
  assert.ok(n[1].syl.onsetShare < 0.42);
  assert.deepEqual(
    n.slice(2).map((a) => a.syl.onsetShare),
    [0.42, 0.42, 0.42, 0.3],
  );
});
test("short first sibilant keeps its voicing contrast and leaves room for the vowel", () => {
  const n = note(0.25, "ɕ");
  const original = { ipa: "ɕ", vot: 0.006, dur: 0.18, pressedRelease: true };
  n.syl.onset = [original];
  prepareArticulation([n], 136);
  const s = n.syl.onset[0];
  assert.ok(s.dur < 0.12 && s.dur > 0.09);
  assert.equal(s.vot, 0.006);
  assert.ok(s.pressedRelease);
  assert.equal(original.dur, 0.18);
  assert.ok(n.syl.voiceLag > 0 && n.syl.voiceLag <= 0.011);
});
test("a short vowel clears the preceding contact without moving pitch, rest or breath boundaries", () => {
  const notes = [note(0.25), note(0.25)];
  notes[1].syl.wordEnd = true;
  const weights = prepareArticulation(notes, 136);
  const pose = (label, t0, t1, targets) => ({
    label,
    t0,
    t1,
    rampIn: 0.03,
    rampOut: 0.03,
    targets,
  });
  const pitch = pose("pitch", 0.2, 0.264, { f0: 240 });
  const contact = {
    ...pose("n", 0.24, 0.29, { ttY: 8 }),
    releaseHold: 0.045,
    speed: 1.55,
  };
  const breath = pose("breath", 0.14, 0.418, { breath: 1 });
  const mouth = pose("a", 0.2, 0.264, { jaw: 1.4 });
  const part = {
    segments: [
      { kind: "vowel", ipa: "a", t0: 0.2, t1: 0.264 },
      { kind: "vowel", ipa: "u", t0: 0.31, t1: 0.4 },
    ],
    gestures: [pitch, contact, breath, mouth],
  };
  const original = structuredClone([pitch, breath, part.segments]);
  fitArticulation(part, weights, notes);
  assert.ok(contact.releaseHold < 0.03 && contact.rampIn < 0.025);
  assert.ok(mouth.speed > 1 && mouth.rampOut < 0.03);
  assert.deepEqual([pitch, breath, part.segments], original);
  const pressure = part.gestures.filter((g) => g.label === "diction");
  assert.equal(pressure.length, 2);
  for (const g of pressure)
    assert.ok(g.t0 - g.rampIn >= breath.t0 && g.t1 + g.rampOut <= breath.t1);
});
