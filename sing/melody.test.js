import test from "node:test";
import assert from "node:assert/strict";
import { compose, rate, track, syllables, tempo } from "./melody.js";
import { isRecording } from "./media.js";

function phrase(melody, bpm = 120, backing = false) {
  const size = Math.round((rate * 60) / bpm);
  const samples = new Float32Array(size * melody.length);
  melody.forEach((m, k) => {
    for (let i = 0; i < size; i++) {
      const t = i / rate;
      const wave = (f) => Math.sin(2 * Math.PI * f * t);
      const f = 440 * 2 ** ((m - 69) / 12);
      const env = Math.min(1, i / 180, Math.max(0, (size - i - 420) / 220));
      samples[k * size + i] =
        (m ? env * (wave(f) * 0.4 + wave(2 * f) * 0.13) : 0) +
        (backing ? 0.09 * wave(110) + 0.03 * wave(220) : 0);
    }
  });
  return samples;
}
test("pitch and tempo are extracted from PCM, preserving an intro, breath and repeated pitch", () => {
  const melody = [0, 0, 60, 62, 64, 64, 0, 67, 69, 71, 72];
  for (const mode of ["solo", "mix"]) {
    const measured = track(phrase(melody, 120, mode === "mix"), mode);
    const score = compose(measured, {
      lyrics: "가 나 다 라 마 바 사 아",
      title: "test",
    });
    assert.equal(score.bpm, 120);
    assert.deepEqual(
      score.notes.map((n) => n.midi),
      [0, 60, 62, 64, 64, 0, 67, 69, 71, 72],
    );
    assert.equal(score.notes[0].beats, 2);
    assert.equal(score.notes[5].beats, 1);
  }
});
test("song words survive a tied vowel and a user tempo override", () => {
  const s = compose(track(phrase([62, 65, 67, 69], 90), "solo"), {
    lyrics: "바-람아!",
    bpm: 90,
    meter: "3/4",
  });
  assert.deepEqual(
    s.notes.map((n) => n.lyric),
    ["바", "-", "람", "아"],
  );
  assert.equal(s.meter, "3/4");
  assert.equal(s.bpm, 90);
  assert.equal(s.alignment.syllables, 3);
});
test("empty clips, bad lyrics and impossible matches are rejected", () => {
  assert.throws(() => track(new Float32Array(12000)), /소리/);
  assert.throws(() => syllables("abc"));
  assert.throws(() => syllables("-하나"));
  assert.throws(() => syllables("가".repeat(321)));
  assert.throws(() => tempo([], 400));
  assert.throws(
    () => compose(track(phrase([64])), { lyrics: "가나다라마바사", bpm: 120 }),
    /너무 짧/,
  );
});
test("dropping MIDI audio preserves the score import path", () => {
  assert.equal(isRecording({ type: "audio/midi", name: "score.mid" }), false);
  assert.equal(isRecording({ type: "video/mp4", name: "clip.mp4" }), true);
  assert.equal(isRecording({ type: "audio/wav", name: "clip.wav" }), true);
});
