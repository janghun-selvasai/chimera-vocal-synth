import type { Plan } from "../wasm/engine.ts";

// Streaming anthem mix. Two gentle shelves attenuate upper harmonics
// more than the fundamental. Let consonants through unchanged.
// Carry filter state through dry blocks and ramp gains per sample.
export function sungTone(plan: Plan, rate: number, lowVoice: boolean) {
  // Continue the fade into the release of the last vowel. Resetting
  // the gain at its nominal end makes an audible bump in the tail.
  const vowels = plan.segments.flatMap((s, i) => {
    if (s.kind !== "vowel") return [];
    const gap = (plan.segments[i + 1]?.t0 ?? Infinity) - s.t1;
    return [{ ...s, tail: gap > 0.18 ? 0.14 : 0 }];
  });
  const alpha = 1 - Math.exp((-2 * Math.PI * 1350) / rate);
  let index = 0,
    low = 0,
    second = 0,
    mix = 0,
    gain = 1;
  return (
    samples: Float32Array,
    start: number,
    count: number,
    hz: number,
    voicing: number,
  ) => {
    const t = (start + count) / rate;
    while (index < vowels.length && t > vowels[index].t1 + vowels[index].tail)
      index++;
    const vowel = vowels[index];
    let target = 0,
      level = 1;
    if (vowel && t >= vowel.t0) {
      const length = vowel.t1 - vowel.t0;
      const age = t - vowel.t0,
        left = vowel.t1 - t;
      // The male part is written one octave lower.
      const height = Math.min(
        1,
        Math.max(0, (hz * (lowVoice ? 2 : 1) - 290) / 210),
      );
      const active = Math.min(
        1,
        age / 0.035,
        (left + vowel.tail) / 0.035,
        voicing * 2,
      );
      target = active * (0.22 + (lowVoice ? 0.23 : 0.36) * height);
      level += 0.14 * target;
      if (length > 0.85) {
        const swell = Math.sin(Math.PI * Math.min(1, age / length));
        level *=
          1 -
          0.24 *
            (1 - swell) *
            Math.min(1, age / 0.07, (left + vowel.tail) / 0.075);
        if (vowel.tail)
          level *=
            0.46 + 0.54 * Math.max(0, Math.min(1, left / (length * 0.3)));
      }
    }
    const dm = (target - mix) / count,
      dg = (level - gain) / count;
    for (let j = start; j < start + count; j++) {
      mix += dm;
      gain += dg;
      const x = samples[j];
      low += alpha * (x - low);
      const y = x + mix * (low - x);
      second += alpha * (y - second);
      samples[j] = gain * (y + mix * (second - y));
    }
  };
}
