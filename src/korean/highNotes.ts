import type { anthemScore } from "./anthem.ts";
import { call } from "../wasm/chimera.ts";
import type { Plan, Gesture } from "../wasm/engine.ts";
import type { BodyName } from "../worklet/protocol.ts";
import type { ReferenceControls, Utterance } from "./synthesize.ts";

export type Singer = "trained" | "beginner";
export const phrases = [
  { words: "하느님이", syllable: "하", line: 1 },
  { words: "삼천리", syllable: "천", line: 2 },
  { words: "대한 사람", syllable: "대", line: 3 },
];
export function singerSource(
  voice: BodyName,
  mode: Singer | "original" = "trained",
): ReferenceControls {
  const source = {
    f0: call<{ f0: number }>("koSpeaker", { body: voice }).f0,
    singing: true,
  };
  if (mode === "original") return source;
  return {
    ...source,
    folds: {
      mechanical: true,
      modes: "competing",
      pressure: 8,
      mass: 1,
      tension: 1,
      contact: 0,
    },
  };
}
type Music = ReturnType<typeof anthemScore>;
export function highNotes(music: Music) {
  const top = Math.max(...music.events.map((n) => n.midi));
  return music.events.filter((n) => n.midi === top);
}

// Only the breath envelope changes between the two demonstrations.
// Never command a pitch jump or toggle the vibratory mode.
export function breathing(music: Music, singer: Singer): Plan {
  const notes = highNotes(music);
  const gestures = music.plan.gestures.flatMap((g): Gesture[] => {
    if (g.targets.breath === undefined) return [g];
    const note = notes.find((n) => n.start >= g.t0 && n.start < g.t1);
    const sustain = 4.9;
    if (!note) return [{ ...g, targets: { breath: sustain / 8 } }];
    const start = note.start;
    const length = music.plan.segments[note.vowel].t1 - start;
    const trained = singer === "trained";
    const points = [
      [g.t0, start + 0.21 * length, sustain],
      [start + 0.46 * length, start + 0.5 * length, trained ? 5.35 : 7.35],
      [start + 0.69 * length, start + 0.78 * length, trained ? sustain : 4.08],
      [start + length, g.t1, sustain],
    ];
    return points.map(([t0, t1, p], i) => ({
      ...g,
      t0,
      t1,
      rampIn: i === 0 ? g.rampIn : t0 - points[i - 1][1],
      rampOut: i === points.length - 1 ? g.rampOut : points[i + 1][0] - t1,
      targets: { breath: p / 8 },
    }));
  });
  return { ...music.plan, gestures };
}

export function rehearsal(music: Music, index: number, singer: Singer) {
  const phrase = phrases[index];
  const high = highNotes(music).find((n) => n.line === phrase.line)!;
  const notes = music.events.filter(
    (n) =>
      n.line === phrase.line &&
      n.syllable >= (phrase.line === 2 ? 3 : 0) &&
      n.syllable < (phrase.line === 2 ? 6 : 4),
  );
  const plan = breathing(music, singer);
  const first = notes[0].start;
  const lastVowel = notes.at(-1)!.vowel;
  // '사람' keeps its final /m/. Drop anticipatory gestures of the next
  // word, which can start before the last vowel reaches its endpoint.
  const finalSegment = lastVowel + (phrase.words.endsWith("람") ? 1 : 0);
  const end = plan.segments[finalSegment].t1;
  const onset = plan.segments[notes[0].vowel - 1].t0;
  const start = first - 0.32;
  const gestures = plan.gestures
    .filter((g) => {
      if (g.targets.breath !== undefined) return g.t1 > first && g.t0 < end;
      if (g.t1 <= onset + 1e-6 || g.t0 >= end - 1e-6) return false;
      return g.t1 < end + 0.001;
    })
    .map((g) => {
      const breath = g.targets.breath !== undefined;
      return {
        ...g,
        t0: Math.max(breath ? onset + 0.01 : first - 0.2, g.t0) - start,
        t1: Math.min(end, g.t1) - start,
        rampIn: g.t0 < first - 0.2 ? 0.04 : g.rampIn,
        rampOut: g.t1 >= end ? (breath ? 0.05 : 0.115) : g.rampOut,
      };
    });
  const segments = plan.segments
    .filter((s) => s.t0 >= onset && s.t0 < end - 1e-6)
    .map((s) => ({ ...s, t0: s.t0 - start, t1: s.t1 - start }));
  return {
    plan: { gestures, segments, end: end - start + 0.06 },
    start,
    notes,
    high,
    highEnd: plan.segments[high.vowel].t1,
  };
}

export type Practice = ReturnType<typeof rehearsal>;
export const styles = ["trained", "beginner"] as const;
export const names = { trained: "숙련자", beginner: "초보자" };

export function measureHigh(take: Utterance, p: Practice) {
  const begin = Math.ceil((p.high.start - p.start) * 100 - 1e-6),
    end = Math.ceil((p.highEnd - p.start) * 100 - 1e-6);
  let deviating = 0,
    peak = 0,
    pressure = 0,
    center = begin;
  // Ignore isolated half-periods when the two modes briefly coexist.
  for (let j = begin; j < end; j++) {
    const { t } = take.frames[j];
    pressure = Math.max(pressure, t.pLung);
    if (
      t.voicing > 0.35 &&
      t.f0 > p.high.hz * 2 ** (3 / 12) &&
      take.edgeShare![j] > 0.5
    )
      deviating += 10;
    if (j < begin + 3 || j >= end - 3) continue;
    const hz = take.frames
      .slice(j - 3, j + 4)
      .map(({ t }) => (t.voicing > 0.35 ? t.f0 : 0))
      .sort((a, b) => a - b)[3];
    if (hz > peak) {
      peak = hz;
      center = j;
    }
  }
  return { deviating, peak, pressure, center: center / 100 };
}

// Match the two complete phrases with a single gain each. Preserve the
// changing level within each high note, and never edit the full song.
export function matchPair(takes: Utterance[]) {
  const levels = takes.map(({ samples }) => {
    let power = 0,
      peak = 0;
    for (const x of samples) {
      power += x * x;
      peak = Math.max(peak, Math.abs(x));
    }
    if (!power) throw Error("비교할 음성이 없습니다.");
    return { peak, rms: Math.sqrt(power / samples.length) };
  });
  const target = Math.min(0.11, ...levels.map((l) => (0.82 * l.rms) / l.peak));
  return takes.map(({ samples }, i) =>
    samples.map((x) => (x * target) / levels[i].rms),
  );
}
