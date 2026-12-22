import { sungTone } from "./sungTone.ts";
import { lessonPlan, type Lesson, type LessonMode } from "./lesson.ts";
import { call, chimeraModule } from "../wasm/chimera.ts";
import {
  activation,
  ARTIC_KEYS,
  koreanPhrases,
  planPhrases,
  type Gesture,
  type HumanArtic,
  type VoiceSource,
  type Plan,
  type BodyMix,
} from "../wasm/engine.ts";
import { writeGestures } from "../wasm/wire.ts";
import { VoiceModel } from "../ui/analysis.ts";
import { PRESETS } from "../ui/body.ts";
import type { BodyName, TelemetryMessage } from "../worklet/protocol.ts";
import {
  decodeTelemetry,
  TELE_HEADER,
  TELE_LABELS,
  telemetryLength,
} from "../worklet/telemetry.ts";

export const STUDIO_CONDITION = "studio" as const;
const RATE = 48000;
const STRIDE = 480; // One model pose per 10 ms of the actual output.
// The CLI's "clear" condition and both studio views use the same source preset.
type VoiceExports = { memory: WebAssembly.Memory } & Record<
  string,
  (...args: number[]) => number
>;

export interface Utterance {
  lesson?: Lesson;
  samples: Float32Array<ArrayBuffer>;
  /** Every four samples: normalised lower/upper opening (two-mass only), cm², cm³/s. */
  foldTrace?: Float32Array;
  /** Normalised fast-mode share at each telemetry frame, pressure sweep only. */
  edgeShare?: Float32Array;
  rate: number;
  frames: TelemetryMessage[];
  first: string;
  segments: {
    ipa: string;
    displayIpa?: string;
    kind: string;
    start: number;
    end: number;
  }[];
}

export function validateInput(input: string, single: boolean): string {
  const text = input.normalize("NFC").trim();
  if (!/[가-힣]/u.test(text)) throw new Error("읽을 한글을 입력해 주세요.");
  if (single && !/^[가-힣]+$/u.test(text))
    throw new Error("띄어쓰기와 문장부호 없이 한 단어를 입력해 주세요.");
  if (/[^가-힣\s\p{P}]/u.test(text))
    throw new Error("숫자와 영문은 한글로 풀어 써 주세요.");
  return text;
}

// Hold just the first phoneme's active articulatory gestures in advance. Breath, pitch
// and noise start on the original score. This retains the complete initial consonant.
function prepareGestures(
  gestures: Gesture[],
  probe: number,
  until: number,
): Gesture[] {
  const result: Gesture[] = [];
  for (const g of gestures) {
    const weight = activation(g, probe);
    if (weight <= 0) continue;
    const targets: Partial<HumanArtic> = {};
    for (const key of ARTIC_KEYS)
      if (g.targets[key] !== undefined) targets[key] = g.targets[key];
    if (Object.keys(targets).length)
      result.push({
        targets,
        t0: 0,
        t1: until,
        rampIn: 0,
        rampOut: 0.025,
        strength: g.strength * weight,
        speed: g.speed,
        label: "prepare",
      });
  }
  return result;
}

/** Optional capture of the source and glottal port, with the same score for both models. */
export interface FoldExperiment {
  mechanical: boolean;
  modes?: "body" | "competing";
  /** Pulse shape only. The mechanical spring ratio and the score stay fixed. */
  vibratoRate?: number;
  shapeTension?: (seconds: number) => number;
  mass: number;
  tension: number;
  contact: number;
  pressure: number;
}
export interface ReferenceControls {
  singing?: boolean;
  folds?: FoldExperiment;
  f0: number;
  brightness?: number;
  body?: BodyMix;
  shapePlan?: (plan: Plan) => Plan;
}

export async function synthesize(
  text: string | Plan,
  prepare: boolean,
  signal: AbortSignal,
  voice: BodyName = "male",
  reference?: ReferenceControls,
  condition: "clear" | "adducted" | "studio" = "clear",
  lessonRequest?: {
    mode: LessonMode;
    fit?: import("./speechFit.ts").SpeechFit;
  },
  onProgress?: (partial: Utterance, readySamples: number) => void,
): Promise<Utterance> {
  const body = reference?.body ?? PRESETS[voice];
  const profile = call<VoiceSource>("koSpeaker", { body: voice });
  const f0 = reference?.f0 ?? profile.f0;
  const options = { body, t0: prepare ? 0.3 : 0.08, f0 };
  let original: Plan;
  let lesson: Lesson | undefined;
  if (typeof text !== "string") original = text;
  else if (lessonRequest) {
    const result = lessonPlan(
      text,
      voice,
      options,
      lessonRequest.mode,
      lessonRequest.fit,
    );
    original = result.score;
    lesson = result.lesson;
  } else {
    const phrases = koreanPhrases(text, condition);
    original =
      condition === "studio"
        ? call<Plan>("koStudioPlan", { phrases, options, speaker: voice })
        : planPhrases(phrases, options);
  }
  const plan = reference?.shapePlan?.(original) ?? original;
  const first = plan.segments[0];
  if (!first) throw new Error("발음할 수 있는 한글을 입력해 주세요.");
  const gestures = [...plan.gestures];
  let skip = 0;
  if (prepare) {
    const voicedControls = plan.gestures.filter((g) =>
      Object.keys(g.targets).some(
        (k) => !ARTIC_KEYS.includes(k as keyof HumanArtic),
      ),
    );
    const acousticStart = Math.min(
      first.t0,
      ...voicedControls.map((g) => g.t0 - g.rampIn),
    );
    skip = Math.max(0, Math.floor(acousticStart * RATE));
    const probe = first.t0 + Math.min(0.045, (first.t1 - first.t0) * 0.45);
    gestures.unshift(...prepareGestures(plan.gestures, probe, first.t0));
  }
  if (gestures.length > 4000)
    throw new Error("문장이 깁니다. 두 문장으로 나누어 읽어 주세요.");
  signal.throwIfAborted();
  const x = new WebAssembly.Instance(chimeraModule(), {})
    .exports as unknown as VoiceExports;
  const h = x.engine_new(RATE);
  try {
    if (body.female || body.child)
      x.engine_set_body(h, body.female, body.child);
    const source = new Float64Array(
      x.memory.buffer,
      x.engine_values(h),
      32,
    ).fill(NaN);
    source[0] = f0;
    const folds = reference?.folds;
    source[2] = folds?.pressure ?? profile.pressure;
    // Use the engine's own cycle variation, leak and tension controls.
    // Isolated contrasts and sustained song keep the calibrated source.
    if (lesson?.conversational) {
      source[3] = 0.21; // breathiness
      source[4] = voice === "male" ? 0.55 : 0.48; // tension
      source[6] = 0.21; // roughness
      source[9] = 11; // drift
    }
    source[11] = reference?.brightness ?? profile.brightness;
    if (reference?.singing) {
      source[3] = 0.28;
      source[4] = 0.44;
      source[6] = 0.15;
      source[8] = voice === "child" ? 5.7 : 5.35;
    }
    if (folds?.vibratoRate !== undefined) source[8] = folds.vibratoRate;
    if (folds?.modes) source[9] = 0; // no imposed drift in the pressure sweep
    x.engine_set_source(h);
    if (condition === "studio" && !folds?.modes)
      x.engine_enable_register(h, profile.f0);
    const tracePtr = folds
      ? x.engine_fold_experiment(
          h,
          Number(folds.mechanical),
          folds.mass,
          folds.tension,
          folds.contact,
        )
      : 0;
    if (folds?.modes)
      x.engine_fold_modes(
        h,
        folds.mass,
        folds.tension,
        folds.contact,
        Number(folds.modes === "competing"),
      );
    const count = writeGestures(
      x.memory.buffer,
      x.engine_records(h),
      gestures,
      4000,
    );
    x.engine_schedule(h, count, 0, 0);
    // Stop precisely at the first retained PCM sample; frame zero is the handoff pose.
    for (let n = 0; n < skip; n += STRIDE)
      x.engine_render(h, Math.min(STRIDE, skip - n));
    const timeOffset = skip / RATE;
    const samples = new Float32Array(
      Math.ceil((plan.end + 0.16) * RATE) - skip,
    );
    const readFrame = (): TelemetryMessage => {
      const p = x.engine_telemetry(h);
      const memory = x.memory.buffer;
      const length = telemetryLength(new Float64Array(memory, p, TELE_HEADER));
      const frame = decodeTelemetry(
        new Float64Array(memory, p, length),
        new Uint8Array(memory, x.engine_tele_labels(h), TELE_LABELS),
      );
      return { ...frame, type: "telemetry", body, load: 0, beatStep: -1 };
    };
    const frames = [readFrame()];
    const take: Utterance = {
      samples,
      edgeShare: folds?.modes
        ? new Float32Array(1 + Math.ceil(samples.length / STRIDE))
        : undefined,
      lesson,
      rate: RATE,
      frames,
      first: first.displayIpa ?? first.ipa,
      segments: plan.segments.map((s) => ({
        ipa: s.ipa,
        displayIpa: s.displayIpa,
        kind: s.kind,
        start: s.t0 - timeOffset,
        end: s.t1 - timeOffset,
      })),
    };
    let previousShape = 0.5; // DEFAULT_SOURCE.tension
    const tone = reference?.singing
      ? sungTone(plan, RATE, voice === "male")
      : undefined;
    let lastYield = performance.now();
    for (let i = 0; i < samples.length; i += STRIDE) {
      const size = Math.min(STRIDE, samples.length - i);
      const shape = folds?.shapeTension?.(i / RATE);
      if (shape !== undefined && shape !== previousShape) {
        previousShape = shape;
        const patch = new Float64Array(
          x.memory.buffer,
          x.engine_values(h),
          32,
        ).fill(NaN);
        patch[4] = shape;
        x.engine_set_source(h);
      }
      const p = folds
        ? x.engine_render_folds(h, size)
        : x.engine_render(h, size);
      if (folds) {
        take.foldTrace ??= new Float32Array(Math.ceil(samples.length / 4) * 4);
        take.foldTrace.set(
          new Float32Array(x.memory.buffer, tracePtr, Math.ceil(size / 4) * 4),
          i,
        );
      }
      samples.set(new Float32Array(x.memory.buffer, p, size), i);
      if (take.edgeShare)
        take.edgeShare[frames.length] = x.engine_edge_share(h);
      const frame = readFrame();
      frames.push(frame);
      tone?.(samples, i, size, frame.t.f0, frame.t.voicing);
      if (performance.now() - lastYield > 14) {
        onProgress?.(take, i + size);
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        signal.throwIfAborted();
        lastYield = performance.now();
      }
    }
    return take;
  } finally {
    x.engine_free(h);
  }
}

/** Interpolate the pose on the PCM clock. Flow and pressure use the most recent measured frame. */
export function playbackAt(take: Utterance, seconds: number) {
  const sample = Math.min(
    take.samples.length,
    Math.max(0, seconds * take.rate),
  );
  const i =
    sample >= take.samples.length
      ? take.frames.length - 1
      : // Decimal grid times like 0.29 can land one ulp before a frame.
        Math.min(take.frames.length - 1, Math.floor(sample / STRIDE + 1e-9));
  const telemetry = take.frames[i];
  const pose = VoiceModel.articFromArray(telemetry.t.artic);
  const next = take.frames[i + 1];
  if (next) {
    const span = Math.min(STRIDE, take.samples.length - i * STRIDE);
    const fraction = Math.max(0, (sample - i * STRIDE) / span);
    ARTIC_KEYS.forEach((key, j) => {
      pose[key] += (next.t.artic[j] - pose[key]) * fraction;
    });
  }
  return { telemetry, pose };
}
