import type { Plan } from "../wasm/engine.ts";
import type { BodyName } from "../worklet/protocol.ts";
import type { Utterance } from "./synthesize.ts";

export const breathStart = 0.22;
const release = 1.52,
  returnAt = 2.7,
  transition = 0.34;
export const checkpoints = [1.4, 2.11, 2.84];
export const excerpt = 0.24;

// Source tension changes the resting opening and return, independently of
// the spring tension slider. Do not restart the oscillator during the glide.
export function registerShape(time: number) {
  const x = Math.max(
    0,
    Math.min(1, (time - release) / transition, (returnAt - time) / transition),
  );
  return 0.5 - 0.38 * x * x * (3 - 2 * x);
}

// The input is the song planner's single level /a/ for this body. Keep
// its vocal tract target and root. Prepare the mouth before the breath.
export function foldLesson(
  plan: Plan,
  body: BodyName,
  change: boolean,
  attack: number,
): Plan {
  const end = 3.7;
  const hz = plan.gestures.find((g) => g.targets.f0)?.targets.f0;
  const vowel = plan.gestures.find((g) => g.label === "a");
  if (!hz || !vowel || plan.segments.length !== 1)
    throw new Error("긴 모음 아의 발성 계획이 필요합니다.");
  plan.gestures = [{ ...vowel, t0: 0.14, t1: end + 0.16, rampIn: 0.1 }];
  const add = (
    t0: number,
    t1: number,
    rampIn: number,
    rampOut: number,
    targets: Plan["gestures"][number]["targets"],
    strength = 1,
  ) => {
    plan.gestures.push({
      t0,
      t1,
      rampIn,
      rampOut,
      targets,
      strength,
      label: "fold lesson",
    });
  };
  add(breathStart + attack, end, attack, 0.12, { breath: 1 });
  add(0.08, end + 0.12, 0.04, 0.05, { f0: hz }, 6);
  add(1.26, 2.95, 0.54, 0.52, { pitchSt: 10 });
  if (change) {
    add(0.16, release, 0.05, transition, { press: 0.84 });
    // These are demonstration settings for the three synthetic bodies.
    add(
      release + transition,
      returnAt - transition,
      transition,
      transition,
      { abduction: body === "male" ? 0.102 : 0.038 },
      2,
    );
    add(returnAt, end + 0.12, transition, 0.05, { press: 0.84 });
  } else add(0.16, end + 0.12, 0.05, 0.05, { press: 0.84 });
  plan.segments[0].t0 = breathStart;
  plan.segments[0].t1 = end;
  plan.end = end + 0.22;
  return plan;
}

const rate = 12000;
const touching = (data: Float32Array, i: number) =>
  data[i * 4] === 0 || data[i * 4 + 1] === 0;

// Confirm three comparable peak intervals, rejecting the slow drift of
// resting position as breath pressure rises. Report the first peak, not
// the (later) instant when there is enough evidence to confirm it.
export function firstPeak(data: Float32Array) {
  const peaks: number[] = [];
  let high = -Infinity,
    low = Infinity,
    index = 0,
    rising = false;
  for (let i = Math.round(breathStart * rate); i < data.length / 4; i++) {
    const x = data[i * 4];
    if (!rising) {
      low = Math.min(x, low);
      if (x - low >= 0.04) {
        high = x;
        index = i;
        rising = true;
      }
    } else if (x > high) {
      high = x;
      index = i;
    } else if (high - x >= 0.04) {
      rising = false;
      low = x;
      peaks.push(index);
      if (peaks.length >= 4) {
        const [a, b, c, d] = peaks.slice(-4);
        const min = Math.min(b - a, c - b, d - c),
          max = Math.max(b - a, c - b, d - c);
        if (min >= 10 && max <= 270 && max <= 1.35 * min) return a;
      }
    }
  }
}

export function inspectLesson(take: Utterance) {
  const data = take.foldTrace!;
  const peak = firstPeak(data);
  let touch: number | undefined;
  if (peak !== undefined) {
    for (let i = peak; i < data.length / 4; i++)
      if (touching(data, i)) {
        touch = i / rate;
        break;
      }
  }
  const series = take.frames.map(({ t }, j) => {
    // 40 ms sliding contact fraction. The posterior gap can still leak.
    const from = Math.max(0, j * 120 - 240),
      to = Math.min(data.length / 4, j * 120 + 240);
    let n = 0;
    for (let i = from; i < to; i++) if (touching(data, i)) n++;
    return {
      pressure: t.pLung,
      hz: t.voicing > 0.2 ? t.f0 : 0,
      contact: n / (to - from),
    };
  });
  return { peak: peak === undefined ? undefined : peak / rate, touch, series };
}
export type Inspection = ReturnType<typeof inspectLesson>;

// Repeat the two steady windows at matched RMS. One common gain limit
// keeps the original peaks below clipping. The full WAV is never modified.
export function compareWindows(take: Utterance, times = checkpoints) {
  const size = Math.round(excerpt * take.rate);
  const gap = Math.round(0.08 * take.rate);
  const clips = times.slice(0, 2).map((at) => {
    const start = Math.round(at * take.rate) - size / 2;
    const samples = take.samples.slice(start, start + size);
    let sum = 0,
      peak = 0;
    for (let i = 0; i < size; i++) {
      samples[i] *= Math.min(
        1,
        i / (0.012 * take.rate),
        (size - i - 1) / (0.012 * take.rate),
      );
      sum += samples[i] ** 2;
      peak = Math.max(peak, Math.abs(samples[i]));
    }
    return { samples, rms: Math.sqrt(sum / size), peak, start };
  });
  if (clips.some((c) => c.rms < 0.0001)) return;
  const target = Math.min(0.14, ...clips.map((c) => (0.8 * c.rms) / c.peak));
  const samples = new Float32Array(4 * size + 3 * gap);
  for (let j = 0; j < 4; j++) {
    const c = clips[j % 2];
    for (let i = 0; i < size; i++)
      samples[j * (size + gap) + i] = (c.samples[i] * target) / c.rms;
  }
  return {
    samples,
    at(seconds: number) {
      const i = Math.floor(seconds * take.rate);
      const j = Math.min(3, Math.floor(i / (size + gap)));
      return (
        (clips[j % 2].start + Math.min(size - 1, i - j * (size + gap))) /
        take.rate
      );
    },
  };
}
