import { call } from "../wasm/chimera.ts";
import {
  planSong,
  type Plan,
  type Syllable,
  type Phrase,
} from "../wasm/engine.ts";
import { PRESETS } from "../ui/body.ts";
import type { BodyName } from "../worklet/protocol.ts";

// Melody by Ahn Eak-tai. Ministry of the Interior and Safety, G major, 4/4.
// https://www.mois.go.kr/chd/sub/a05/story/screen.do
// Each group is a bar. A negative MIDI value continues the previous syllable.
// The fourth beat of every system's last bar is a quarter rest.
export const lines = [
  "동해물과 백두산이 마르고 닳도록",
  "하느님이 보우하사 우리나라 만세",
  "무궁화 삼천리 화려강산",
  "대한 사람 대한으로 길이 보전하세",
];
type Bar = [number, number][];
const ending: Bar[] = [
  [
    [74, 1.5],
    [72, 0.5],
    [71, 1],
    [69, 1],
  ],
  [
    [67, 1],
    [66, 0.5],
    [-64, 0.5],
    [62, 1],
    [59, 1],
  ],
  [
    [62, 1],
    [67, 1],
    [69, 0.5],
    [69, 0.5],
    [71, 1],
  ],
  [[67, 3]],
];
const systems: Bar[][] = [
  [
    [
      [62, 1],
      [67, 1.5],
      [66, 0.5],
      [64, 1],
    ],
    [
      [67, 1],
      [62, 1],
      [59, 1],
      [62, 1],
    ],
    [
      [67, 1],
      [69, 0.5],
      [71, 0.5],
      [72, 1.5],
      [71, 0.5],
    ],
    [[69, 3]],
  ],
  ending,
  [
    [
      [66, 1.5],
      [-67, 0.5],
      [69, 1],
      [66, 1],
    ],
    [
      [71, 1.5],
      [-72, 0.5],
      [74, 1],
      [71, 1],
    ],
    [
      [69, 1],
      [67, 1],
      [66, 1],
      [-67, 1],
    ],
    [[69, 3]],
  ],
  ending,
];
export const bpm = 80;
export const beat = 60 / bpm;
export const intro = 0.32;
export const lineStart = (line: number) => intro + line * 16 * beat;
export interface SongEvent {
  line: number;
  syllable: number;
  midi: number;
  start: number;
  end: number;
  hz: number;
  vowel: number;
}
export function anthemScore(voice: BodyName, vibrato = true) {
  const plan: Plan = { gestures: [], segments: [], end: lineStart(4) };
  const events: SongEvent[] = [];
  for (const [line, words] of lines.entries()) {
    const [[, syllables]] = call<[Phrase, Syllable[]][]>("koLessonGroups", {
      text: words,
    });
    let syllable = -1;
    let t = lineStart(line);
    const notes = systems[line].flat().map(([value, beats]) => {
      const midi = Math.abs(value) - (voice === "male" ? 12 : 0);
      const held = value < 0;
      if (!held) syllable++;
      const source = syllables[syllable];
      const syl = held
        ? { ...source, onset: [], coda: [], melisma: true }
        : source;
      events.push({
        line,
        syllable,
        midi,
        start: t,
        end: t + beats * beat,
        hz: 440 * 2 ** ((midi - 69) / 12),
        vowel: -1,
      });
      t += beats * beat;
      return { syl, midi, beats };
    });
    if (syllable + 1 !== syllables.length)
      throw Error("가사와 음표 수가 맞지 않습니다.");
    const part = planSong(notes, {
      body: PRESETS[voice],
      bpm,
      t0: lineStart(line),
      vibrato: vibrato ? 28 : 0,
    });
    // The engine blends vibrato against a resting weight of 0.05. With
    // strength 4 even the beginning of a ramp gets nearly full depth.
    // Match the resting weight, doubling the target to preserve peak depth.
    for (const g of part.gestures) {
      if (!g.targets.vibrato) continue;
      const vowel = part.segments.find(
        (s) => s.kind === "vowel" && Math.abs(s.t1 - g.t1) < 0.001,
      );
      if (!vowel) continue;
      const length = vowel.t1 - vowel.t0;
      g.strength = 0.05;
      g.targets.vibrato *= 2 * Math.min(1.12, length / 0.88);
      g.rampIn = Math.min(0.48, length * 0.45);
      g.t0 = vowel.t0 + Math.min(0.115, length * 0.2) + g.rampIn;
      g.rampOut = Math.min(0.19, length * 0.23);
      g.t1 = vowel.t1 - g.rampOut;
    }
    plan.gestures.push(...part.gestures);
    plan.segments.push(...part.segments);
  }
  let n = 0;
  for (const [i, s] of plan.segments.entries()) {
    if (s.kind !== "vowel") continue;
    const e = events[n++];
    if (!e || Math.abs(e.start - s.t0) > 0.001)
      throw Error("음표 시작과 모음이 다릅니다.");
    e.vowel = i;
  }
  if (n !== events.length) throw Error("음표의 모음이 누락되었습니다.");
  // Ease into the first vowel after each breath and relax the last one.
  // Leave all the intervening slides, including melismas, to the engine.
  for (const [i, note] of events.entries()) {
    const { t0, t1 } = plan.segments[note.vowel];
    if (events[i - 1]?.line !== note.line)
      plan.gestures.push({
        t0,
        t1: t0 + 0.018,
        rampIn: 0.07,
        rampOut: 0.15,
        strength: 1,
        targets: { pitchSt: -0.48 },
      });
    if (events[i + 1]?.line !== note.line)
      plan.gestures.push({
        t0: t1 - 0.035,
        t1,
        rampIn: 0.32,
        rampOut: 0.04,
        strength: 1,
        targets: { pitchSt: -0.34 },
      });
  }
  return { plan, events };
}
