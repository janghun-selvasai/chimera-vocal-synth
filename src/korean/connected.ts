import type { Plan } from "../wasm/types.ts";
import type { BodyName } from "../worklet/protocol.ts";

// A lateral and the closure of a coronal stop or affricate share a tongue-tip target. The lateral
// channel has its own inertia and must return to zero *before* the release.
// Keep the original segments, including syllable times and the stop VOT.
export function connectSpeech({ segments, gestures }: Plan) {
  for (const [i, stop] of segments.entries()) {
    const prev = segments[i - 1];
    if (
      !["d", "tɕ", "dʑ"].includes(stop.ipa) ||
      prev?.ipa !== "l" ||
      Math.abs(prev.t1 - stop.t0) > 1e-5
    )
      continue;
    const lateral = gestures.find(
      (g) =>
        g.label === "l" &&
        g.targets.lateral === 1 &&
        g.t1 > prev.t0 &&
        g.t0 < prev.t1,
    );
    const seal = gestures.find(
      (g) =>
        g.label === stop.ipa &&
        g.targets.ttY !== undefined &&
        g.t1 > stop.t0 &&
        g.t0 < stop.t1,
    );
    if (lateral && seal) {
      lateral.t1 = Math.max(lateral.t0 + 0.015, stop.t0 - 0.02);
      lateral.rampOut = 0.012;
      seal.targets.lateral = 0;
      seal.speed = 2.1;
    }
  }
}

// A short pulse of effort alters both the pressure and the open phase.
// Pitch and glottal changes are separate so a stop's own pitch cue survives.
export function phraseVoice(
  { segments, gestures }: Plan,
  voice: BodyName,
  baseHz: number,
) {
  for (const b of gestures.filter((g) => g.label === "breath")) {
    const vowels = segments.filter(
      (s) => s.kind === "vowel" && s.t0 >= b.t0 - 0.001 && s.t0 < b.t1,
    );
    if (vowels.length < 3) continue;
    const end = vowels.at(-1)!;
    gestures.push({
      label: "ease",
      t0: end.t1 - 0.022,
      t1: end.t1,
      rampIn: 0.105,
      rampOut: 0.01,
      strength: 2,
      targets: { abduction: 0.016 },
    });
    for (const [i, v] of vowels.entries()) {
      const final = v === end;
      const a = v.t0 + 0.014,
        len = v.t1 - v.t0;
      gestures.push({
        label: "effort",
        t0: a,
        t1: a + 0.019,
        rampIn: 0.036,
        rampOut: Math.min(len, 0.095),
        strength: 1,
        targets: {
          press: i === 1 ? 0.3 : final ? 0.035 : 0.14,
          breath: i === 1 ? 1.22 : final ? 0.68 : 0.95,
        },
      });
      const accent = i === 1 && voice !== "child";
      const falling =
        final &&
        !gestures.some(
          (g) =>
            g.label === "pitch" &&
            Math.abs(g.t0 - v.t0) < 0.001 &&
            (g.targets.f0 ?? 0) > baseHz,
        );
      if (!accent && !falling) continue;
      if (
        gestures.some(
          (g) =>
            g.targets.pitchSt !== undefined &&
            g.t0 >= v.t0 - 0.001 &&
            g.t0 < a + 0.035,
        )
      )
        continue;
      const t = final ? v.t1 - 0.02 : a + 0.01;
      gestures.push({
        label: "contour",
        t0: t,
        t1: t + 0.012,
        rampIn: final ? len * 0.72 : 0.035,
        rampOut: final ? 0.021 : Math.min(len * 0.8, 0.085),
        strength: 1,
        targets: { pitchSt: final ? -1.55 : 1.6 },
      });
    }
  }
}
