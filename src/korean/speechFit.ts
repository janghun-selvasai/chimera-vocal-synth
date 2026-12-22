import type { Phrase, Plan } from "../wasm/engine.ts";

export type SpeechFit = {
  offsets: number[];
  duration: number;
  articulation: boolean;
};
// Perceptual pitch intervals, not a copy of a speaker's absolute pitch.
// See tools/korean/learn_questions.py for the local calibration.
export const studioFit: SpeechFit = {
  offsets: [2.85, 1.39, -2.05, -1.7],
  duration: 0.75,
  articulation: true,
};

export function speechTiming(
  phrase: Phrase,
  syllables: number,
  fit: SpeechFit,
) {
  if (syllables < 3) return;
  const scale =
    phrase.intonation === "question"
      ? 1 - (1 - fit.duration) * Math.min(1, 5 / syllables)
      : 1;
  for (const [i, s] of phrase.segments.entries()) {
    if (s.dur === undefined) continue;
    // Protect the vowel after a long release. The planner subsequently
    // applies its final lengthening and its question-specific compression.
    if ("aiueoɛʌɯ".includes(s.ipa)) {
      const release = phrase.segments[i - 1]?.vot ?? 0;
      const reserve =
        release >= 0.08
          ? s.dur
          : release >= 0.06
            ? 0.115
            : release > 0
              ? 0.11
              : 0.085;
      s.dur = Math.max(Math.min(s.dur, reserve), s.dur * scale);
    } else if (["g", "d", "b"].includes(s.ipa))
      s.dur = Math.max(0.052, s.dur * scale);
    else if (["tɕ", "dʑ"].includes(s.ipa))
      s.dur = Math.max(0.09, s.dur * scale);
  }
}

export function questionContour(i: number, n: number, offsets: number[]) {
  if (n < 3) return 0;
  const u = (i * (offsets.length - 1)) / (n - 1),
    a = Math.floor(u);
  const change =
    offsets[a] + (u - a) * ((offsets[a + 1] ?? offsets[a]) - offsets[a]);
  return change * Math.min(1, 5 / n);
}

// During a lip seal the tongue can prepare the following vowel. During
// a tongue seal, lips can round early. Do not borrow across a pause or
// soften the actual closure. Frication and release retain separate clocks.
export function anticipate(plan: Plan) {
  const { segments, gestures } = plan;
  for (const [i, c] of segments.entries()) {
    const v = segments[i + 1],
      prev = segments[i - 1];
    if (
      !prev ||
      prev.kind !== "vowel" ||
      v?.kind !== "vowel" ||
      Math.abs(prev.t1 - c.t0) > 1e-5 ||
      Math.abs(v.t0 - c.t1) > 1e-5
    )
      continue;
    const g = gestures.find(
      (g) =>
        g.label === v.ipa &&
        Math.abs(g.t0 - v.t0) < 0.001 &&
        g.targets.jaw !== undefined,
    );
    if (!g) continue;
    const { tbX, tbY, lipAp, lipWidth, lipProt } = g.targets;
    const lips = ["p", "m", "b"].includes(c.ipa);
    const rounded = ["u", "o"].includes(v.ipa);
    if (lips || (rounded && ["k", "g", "d", "t", "n"].includes(c.ipa))) {
      gestures.push({
        label: "anticipation",
        t0: c.t0 + 0.01,
        t1: c.t1,
        rampIn: 0.028,
        rampOut: 0.018,
        strength: 0.85,
        targets: lips ? { tbX, tbY } : { lipAp, lipProt, lipWidth },
      });
    }
  }
  for (const s of segments) {
    if (s.kind === "affricate") {
      const stop = gestures.find(
        (g) =>
          g.label === s.ipa &&
          g.targets.ttY !== undefined &&
          g.t0 <= s.t0 + 0.005 &&
          g.t1 > s.t0,
      );
      if (stop && stop.targets.lateral === undefined) {
        // Keep the vowel clear until the closure. Give the seal a
        // faster final approach instead of borrowing its whole attack.
        stop.rampIn = Math.min(0.021, stop.rampIn);
        stop.speed = 1.45;
      }
      // Keep a distinct release after the short seal.
      const air = gestures.find(
        (g) => g.label === "aspiration" && g.t0 >= s.t0 - 0.005 && g.t0 < s.t1,
      );
      if (air && s.displayIpa?.includes("ʰ"))
        air.t1 = Math.max(s.t1, air.t1 - 0.014);
    }
    if (s.kind === "fricative" && ["s", "ɕ"].includes(s.ipa)) {
      const tense = s.displayIpa?.includes("͈");
      const air = gestures.find(
        (g) =>
          g.targets.abduction !== undefined &&
          g.t0 <= s.t0 + 0.005 &&
          g.t1 >= s.t1 - 0.005,
      );
      if (air) {
        air.targets.abduction = tense ? 0.24 : 0.32;
        if (tense) air.rampOut = 0.018;
      }
    }
  }
}
