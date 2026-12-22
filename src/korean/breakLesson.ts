import type { Plan } from "../wasm/engine.ts";
import type { Utterance } from "./synthesize.ts";

// Keep the note and posture fixed. Overlapping raised-cosine ramps sum
// to one. Hold the same intermediate pressure on both legs of the sweep.
export function pressurePlan(plan: Plan): Plan {
  const vowel = plan.gestures.find((g) => g.label === "a");
  const pitch = plan.gestures.find((g) => g.targets.f0);
  if (!vowel || !pitch || plan.segments.length !== 1)
    throw new Error("긴 모음 아의 발성 계획이 필요합니다.");
  plan.gestures = [vowel, pitch].map((g) => ({
    ...g,
    t0: 0.14,
    t1: 4.82,
    rampIn: 0.1,
    rampOut: 0.06,
  }));
  const steps = [
    [0.38, 0.72, 0.54],
    [1.19, 1.57, 0.755],
    [2.16, 2.64, 1],
    [3.23, 3.61, 0.755],
    [4.08, 4.55, 0.54],
  ];
  for (const [i, [t0, t1, breath]] of steps.entries()) {
    plan.gestures.push({
      t0,
      t1,
      rampIn: t0 - (steps[i - 1]?.[1] ?? 0.22),
      rampOut: (steps[i + 1]?.[0] ?? 4.73) - t1,
      strength: 1,
      targets: { breath },
      label: "breath",
    });
  }
  plan.segments[0].t0 = 0.22;
  plan.segments[0].t1 = 4.55;
  plan.end = 4.89;
  return plan;
}

export const holds = [1.44, 3.48];
export interface Flip {
  time: number;
  pressure: number;
  from: number;
  to: number;
}
export function inspectBreak(take: Utterance) {
  const share = take.edgeShare!;
  const frames = take.frames.map(({ t }, i) => ({
    hz: t.voicing > 0.2 ? t.f0 : 0,
    pressure: t.pLung,
    share: share[i],
  }));
  // Require sustained periodic motion on both sides. A single errant
  // period, a moment of silence or a weak competing mode is not a break.
  function stable(i: number, high: boolean) {
    const values = frames.slice(i - 3, i + 4);
    if (
      values.length !== 7 ||
      values.some((v) => v.hz <= 0 || (high ? v.share < 0.75 : v.share > 0.25))
    )
      return;
    const freqs = values.map((v) => v.hz).sort((a, b) => a - b);
    if (freqs[6] / freqs[0] > 1.1) return;
    return freqs[3];
  }
  const events: Flip[] = [];
  for (let i = 15; i < frames.length - 15; i++) {
    const a = frames[i - 1],
      b = frames[i];
    const up = b.share >= 0.5;
    if (up === a.share >= 0.5) continue;
    const from = stable(i - 12, !up),
      to = stable(i + 12, up);
    if (!from || !to || (up ? to / from : from / to) < 1.2) continue;
    const mix = (0.5 - a.share) / (b.share - a.share);
    const time = (i - 1 + mix) / 100;
    if (events.length && time - events.at(-1)!.time < 0.18) continue;
    events.push({
      time,
      pressure: a.pressure + mix * (b.pressure - a.pressure),
      from,
      to,
    });
  }
  return {
    frames,
    events,
    up: events.find((e) => e.to > e.from),
    down: events.find((e) => e.to < e.from),
  };
}
export type BreakAnalysis = ReturnType<typeof inspectBreak>;
