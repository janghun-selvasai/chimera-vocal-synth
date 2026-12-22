import { call } from "../wasm/chimera.ts";
import {
  planSong,
  type Phrase,
  type Plan,
  type PlanOptions,
  type Syllable,
} from "../wasm/engine.ts";
import type { BodyName } from "../worklet/protocol.ts";
import {
  studioFit,
  type SpeechFit,
  speechTiming,
  questionContour,
  anticipate,
} from "./speechFit.ts";
import { connectSpeech, phraseVoice } from "./connected.ts";

export type LessonMode =
  "text" | "statement" | "question" | "level" | "melody" | "vibrato";
export interface LessonSyllable {
  text: string;
  first: number;
  nucleus: number;
  last: number;
  beat?: number;
  hz?: number;
  noteEnd?: number;
}
export interface Lesson {
  mode: LessonMode;
  syllables: LessonSyllable[];
  conversational?: boolean;
}

type Group = [Phrase, Syllable[]];
const bpm = 108;
const roots = { male: 48, female: 57, child: 62 };
const tune = [0, 2, 3, 5, 3, 2];

// Only multi-syllable speech uses the conversational timing. A long release
// consumes part of the following vowel, so reserve more time for aspiration.
function speechRhythm(phrase: Phrase, syllables: Syllable[]) {
  const letters = phrase.words.join("");
  if (phrase.pause === 0.16 && letters.length >= 3) phrase.pause = 0.11;
  if (syllables.length < 3) return;
  let index = 0;
  for (const [i, syl] of syllables.entries()) {
    const aspirated = (syl.onset[0]?.vot ?? 0) >= 0.08;
    index += syl.onset.length;
    const vowel = phrase.segments[index];
    const remaining = syllables.length - i;
    // The studio planner already shortens the tail of a question.
    if (remaining === 1) vowel.dur = 0.19;
    else if (aspirated) vowel.dur = 0.133;
    else if (phrase.intonation === "question" && remaining === 2)
      vowel.dur = 0.145;
    else if (syl.wordEnd && "은는이가을를에와도".includes(letters[i]))
      vowel.dur = 0.095;
    else if (syl.coda.length) vowel.dur = 0.104;
    else if (i === 0) vowel.dur = 0.112;
    else vowel.dur = syl.wordEnd ? 0.129 : 0.118;
    index += 1 + syl.coda.length;
  }
  for (const sound of phrase.segments) {
    if (["tɕ", "dʑ"].includes(sound.ipa)) sound.dur = 0.104;
    if (["g", "d", "b"].includes(sound.ipa)) sound.dur = 0.063;
    // Coordinate the folds with the end of frication to keep /i/ audible.
    if (sound.ipa === "tɕ" && sound.vot === 0.09) sound.vot = 0.055;
  }
}

function speechScore(
  groups: Group[],
  options: PlanOptions,
  voice: BodyName,
  fit: SpeechFit,
) {
  for (const [phrase, syllables] of groups) {
    speechRhythm(phrase, syllables);
    speechTiming(phrase, syllables.length, fit);
  }
  const phrases = groups.map(([phrase]) => phrase);
  const plan = call<Plan>("koStudioPlan", { phrases, options, speaker: voice });
  const pitches = plan.gestures.filter(
    (g) => g.label === "pitch" && g.targets.f0,
  );
  let offset = 0;
  for (const [phrase, syllables] of groups) {
    const second = pitches[offset + 1];
    if (syllables.length >= 3 && second?.targets.f0)
      second.targets.f0 *= 2 ** (2 / 12);
    if (phrase.intonation === "question")
      for (let i = 0; i < syllables.length; i++) {
        const g = pitches[offset + i];
        if (g?.targets.f0)
          g.targets.f0 *=
            2 ** (questionContour(i, syllables.length, fit.offsets) / 12);
      }
    offset += syllables.length;
  }
  connectSpeech(plan);
  if (fit.articulation && groups.some(([, s]) => s.length >= 3))
    anticipate(plan);
  phraseVoice(
    plan,
    voice,
    options.f0 ?? call<{ f0: number }>("koSpeaker", { body: voice }).f0,
  );
  return plan;
}

export function lessonPlan(
  text: string,
  voice: BodyName,
  options: PlanOptions,
  mode: LessonMode,
  fit = studioFit,
) {
  const groups = call<Group[]>("koLessonGroups", { text });
  const lesson: Lesson = { mode, syllables: [] };
  const music = mode === "level" || mode === "melody" || mode === "vibrato";
  const plan: Plan = { segments: [], gestures: [], end: 0 };
  let t = 0.3,
    index = 0;
  for (const [phrase, syllables] of groups) {
    // A punctuation boundary remains a breath break even when changing intonation.
    if (mode === "statement" || mode === "question") phrase.intonation = mode;
    const letters = phrase.words.join("");
    const start = t;
    const notes = syllables.map((syl, i) => {
      const first = index;
      const nucleus = first + syl.onset.length;
      const last = nucleus + syl.coda.length;
      index = last + 1;
      const item: LessonSyllable = { text: letters[i], first, nucleus, last };
      lesson.syllables.push(item);
      const final = i === syllables.length - 1;
      const offset =
        mode === "level"
          ? 0
          : final
            ? syllables.length <= 2
              ? 3
              : 0
            : tune[i % tune.length];
      const midi = roots[voice] + offset;
      const beats = final ? 2 : i % 3 === 2 ? 1 : 0.75;
      if (music) {
        item.beat = t;
        item.hz = 440 * 2 ** ((midi - 69) / 12);
        t += (beats * 60) / bpm;
        item.noteEnd = t;
      }
      return { syl, midi, beats };
    });
    if (music) {
      const group = planSong(notes, {
        body: options.body,
        t0: start,
        bpm,
        vibrato: mode === "vibrato" ? 35 : 0,
      });
      plan.gestures.push(...group.gestures);
      plan.segments.push(...group.segments);
      plan.end = group.end;
      t += phrase.pause + 0.15;
    }
  }
  const score = music ? plan : speechScore(groups, options, voice, fit);
  lesson.conversational =
    !music && groups.some(([, syllables]) => syllables.length >= 3);
  if (
    index !== score.segments.length ||
    !lesson.syllables.every((s) => score.segments[s.nucleus]?.kind === "vowel")
  )
    throw new Error("가사의 음절과 발음 구간을 연결하지 못했습니다.");
  return { score, lesson };
}
