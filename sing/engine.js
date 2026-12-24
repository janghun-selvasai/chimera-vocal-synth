import { shapeBreath, expressionGain } from "./expression.js";
import { prepareArticulation, fitArticulation } from "./articulation.js";
import { connect, releases, singable } from "./phrasing.js";
import { isVocal } from "./score.js";
import { call } from "../src/wasm/chimera.ts";
import { planSong, NEUTRAL } from "../src/wasm/engine.ts";
import { PRESETS } from "../src/ui/body.ts";
import { singerSource } from "../src/korean/highNotes.ts";
import { tuneVowels } from "../src/korean/performance.ts";
import { synthesize, playbackAt } from "../src/korean/synthesize.ts";
import { MouthStage } from "../src/korean/poseGuide.ts";
export { speechUrl } from "../src/korean/speechAudio.ts";

export function stage(canvas) {
  const view = new MouthStage(canvas);
  return (voice, take, time, dt) => {
    view.setBody(PRESETS[voice]);
    const f =
      take?.frames.length && time * take.rate <= take.ready
        ? playbackAt(take, time)
        : null;
    view.draw(f?.pose ?? NEUTRAL, dt, undefined, f?.telemetry ?? null);
    return f?.telemetry.t.voicing > 0.1 ? Math.round(f.telemetry.t.f0) : 0;
  };
}
export function makePlan(score, voice, shift, style) {
  const plan = { gestures: [], segments: [], end: 0.32, curve: [] };
  const phrase = [];
  function flush() {
    if (!phrase.length) return;
    const text = phrase
      .map((n) => n.lyric)
      .join("")
      .replaceAll("-", "")
      .trim();
    const syllables = call("koLessonGroups", { text }).flatMap(
      (pair) => pair[1],
    );
    let i = -1;
    const notes = phrase.map(({ midi, beats, lyric }) => {
      const held = lyric === "-";
      if (!held) i++;
      const syl = syllables[i];
      if (!syl) throw Error("한글 가사와 음표 수를 확인해 주세요.");
      return {
        midi: midi + shift,
        beats,
        syl: singable(syl, held),
      };
    });
    if (i + 1 !== syllables.length)
      throw Error("가사를 더 짧게 나누어 주세요.");
    const weights = prepareArticulation(notes, score.bpm);
    const part = planSong(notes, {
      body: PRESETS[voice],
      bpm: score.bpm,
      t0: plan.end,
      vibrato: { plain: 0, natural: 24, rich: 43 }[style],
    });
    for (const g of part.gestures) {
      if (!g.targets.vibrato) continue;
      const v = part.segments.find(
        (s) => s.kind === "vowel" && Math.abs(s.t1 - g.t1) < 0.001,
      );
      if (!v) continue;
      const len = v.t1 - v.t0;
      g.strength = 0.05;
      g.targets.vibrato *= 2 * Math.min(1, len / 0.86);
      g.rampIn = Math.min(0.4, len * 0.4);
      g.rampOut = Math.min(0.18, len * 0.2);
      g.t0 = v.t0 + Math.min(0.12, len * 0.18) + g.rampIn;
      g.t1 = v.t1 - g.rampOut;
    }
    connect(part);
    fitArticulation(part, weights, notes);
    shapeBreath(part, phrase, plan.curve);
    plan.segments.push(...part.segments);
    plan.gestures.push(...part.gestures);
    for (const n of phrase) plan.end += (n.beats * 60) / score.bpm;
    phrase.length = 0;
  }
  for (const n of score.notes) {
    if (isVocal(n)) phrase.push(n);
    else {
      flush();
      plan.end += (n.beats * 60) / score.bpm;
    }
  }
  flush();
  return tuneVowels(plan, voice);
}
export async function sing(plan, voice, signal, progress) {
  let fade, gain;
  function process(take, until) {
    gain ??= expressionGain(plan.curve, take.rate);
    gain(take.samples, until);
    fade ??= releases(plan.segments, take.rate);
    fade(take.samples, until);
  }
  const result = await synthesize(
    plan,
    false,
    signal,
    voice,
    singerSource(voice, "original"),
    "studio",
    undefined,
    (take, until) => {
      process(take, until);
      progress?.(take, until);
    },
  );
  process(result, result.samples.length);
  return result;
}
