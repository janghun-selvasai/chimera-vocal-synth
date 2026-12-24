import test from "node:test";
import assert from "node:assert/strict";
import { connect, releases, singable } from "./phrasing.js";

test("a short vowel keeps room for the coda and next onset together", () => {
  const syl = { onset: [{ ipa: "t", vot: 0.04 }], coda: [{ ipa: "l" }] };
  const sung = singable(syl, false);
  assert.ok(0.211 * (1 - sung.onsetShare) > 0.12);
  assert.deepEqual(sung.onset, syl.onset);
  assert.equal(singable({ ...syl, onsetShare: 0.32 }, false).onsetShare, 0.32);
  const hold = singable(syl, true);
  assert.equal(hold.melisma, true);
  assert.deepEqual(hold.onset, []);
  assert.deepEqual(hold.coda, []);
});
test("only adjacent vowels share a bounded transition, leaving beat times intact", () => {
  const segments = ["vowel", "vowel", "stop", "vowel"].map((kind, i) => ({
    kind,
    t0: i * 0.1,
    t1: (i + 1) * 0.1,
  }));
  const gestures = segments.map((s) => ({
    ...s,
    label: "pitch",
    targets: {},
    rampIn: 0.06,
    rampOut: 0.06,
  }));
  connect({ segments, gestures });
  assert.deepEqual(
    gestures.map((g) => g.t0),
    segments.map((s) => s.t0),
  );
  assert.ok(gestures[0].rampOut <= 0.042);
  assert.equal(gestures[1].rampIn, gestures[0].rampOut);
  assert.equal(gestures[1].rampOut, 0.06);
  assert.equal(gestures[3].rampIn, 0.06);
});
test("phrase release retains the consonant, fades into rest and is independent of stream block size", () => {
  const seg = [
    { kind: "vowel", t0: 0, t1: 0.5 },
    { kind: "vowel", t0: 0.5, t1: 0.9 },
    { kind: "nasal", t0: 0.9, t1: 1 },
    { kind: "vowel", t0: 1.5, t1: 2 },
  ];
  const ms = 48;
  const pcm = new Float32Array(2300 * ms)
    .fill(0.25, 0, 1000 * ms)
    .fill(0.25, 1500 * ms, 2000 * ms);
  const whole = pcm.slice();
  releases(seg, 48000)(whole, whole.length);
  const step = releases(seg, 48000);
  for (const n of [1, 498, 811, 950, 951, 1020, 1140, 1500, 1800, 2300])
    step(pcm, n * ms);
  assert.deepEqual(pcm, whole);
  assert.equal(whole[499 * ms], whole[700 * ms]);
  assert.ok(whole[999 * ms] > 0.09 && whole[999 * ms] < whole[900 * ms]);
  assert.ok(whole[1005 * ms] > 0);
  assert.ok(whole.slice(1200 * ms, 1500 * ms).every((v) => v === 0));
  assert.equal(whole[1500 * ms], 0.25);
  assert.ok(whole[1999 * ms] < whole[999 * ms]);
  assert.equal(whole.at(-1), 0);
});
