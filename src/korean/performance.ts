import { VoiceModel } from "../ui/analysis.ts";
import { PRESETS } from "../ui/body.ts";
import { NEUTRAL, type Plan, type Gesture } from "../wasm/engine.ts";
import type { BodyName } from "../worklet/protocol.ts";
import { lines, type anthemScore } from "./anthem.ts";
import { breathing, type Singer } from "./highNotes.ts";
import type { Utterance } from "./synthesize.ts";

type Music = ReturnType<typeof anthemScore>;
export type Expression = "plain" | "lyric" | "bold";

// Keep the vowel's F2 neighbourhood. As F0 approaches the first
// resonance of a close vowel, try successively more open configurations.
// In the lower part use H2 as the reference, with less movement.
export function tuneVowels(plan: Plan, voice: BodyName): Plan {
  const model = new VoiceModel(PRESETS[voice], 48000);
  const lower = voice === "male";
  try {
    const gestures = plan.gestures.map((g) => {
      const { jaw, tbX, tbY, lipAp } = g.targets;
      if (
        jaw === undefined ||
        tbX === undefined ||
        tbY === undefined ||
        lipAp === undefined
      )
        return g;
      const v = plan.segments.find(
        (s) =>
          s.kind === "vowel" &&
          s.ipa === g.label &&
          Math.abs(s.t0 - g.t0) < 0.001,
      );
      if (!v) return g;
      const hz = plan.gestures.find(
        (p) => p.targets.f0 && Math.abs(p.t0 - v.t0) < 0.001,
      )?.targets.f0;
      if (!hz) return g;
      const ref = hz * (lower ? 2 : 1);
      const range = Math.min(1, (ref - 335) / 245);
      if (range <= 0) return g;
      const pose = { ...NEUTRAL, ...g.targets };
      const [r1, r2] = model.transfer(pose).formants;
      if (!(r1 > 0 && r2 > 0)) return g;
      const scale = lower ? 0.65 : 1;
      const start = 0.24 * range * scale;
      let best = g,
        cost = Infinity;
      for (let i = 0; i < 6; i++) {
        const d = start + i * 0.085 * scale;
        const update = {
          jaw: Math.min(2.55, jaw + d),
          tbX: tbX + (2.6 - tbX) * d * 0.16,
          tbY: Math.max(4.8, tbY - 0.68 * d),
          lipAp: Math.min(2.35, lipAp + 0.52 * d),
        };
        const [f1, f2] = model.transfer({ ...pose, ...update }).formants;
        if (!(f1 > 0 && f2 > 0) || Math.abs(f2 / r2 - 1) > 0.135) continue;
        const error =
          Math.abs(f1 - Math.max(r1, ref * 1.04)) +
          Math.abs(f2 - r2) * 0.07 +
          d * 14;
        if (error < cost) {
          cost = error;
          best = { ...g, targets: { ...g.targets, ...update } };
        }
        if (r1 > ref * 1.04) break;
      }
      return best;
    });
    return { ...plan, gestures };
  } finally {
    model.dispose();
  }
}

// The pressure experiment keeps its two peaks/valleys intact. Split
// only the sustained delivery between them. The reserve is a model of
// effort accumulated during this line, not a measurement of lung volume.
function phrasing(
  music: Music,
  plan: Plan,
  express: Exclude<Expression, "plain">,
): Plan {
  const bold = express === "bold";
  const gestures: Gesture[] = [];
  const inlets = plan.gestures.filter((g) => g.targets.breath !== undefined);
  const high = Math.max(...music.events.map((e) => e.midi));
  // Stress word boundaries written in the lyric. Save a little more
  // breath for the last appeal of the verse and the refrain.
  const words = lines.map((line) =>
    line
      .split(" ")
      .flatMap((word) => [word, ...Array<string>(word.length - 1).fill("")]),
  );
  const costs = music.events.map(
    (n) => (n.end - n.start) * (0.8 + 0.2 * 2 ** ((n.midi - high) / 12)),
  );
  const total = lines.map((_, line) =>
    music.events.reduce((s, n, i) => s + (n.line === line ? costs[i] : 0), 0),
  );
  let spent = 0;
  const notes = music.events.map((n, i) => {
    const prev = music.events[i - 1];
    const word = words[n.line][n.syllable];
    if (prev?.line !== n.line) spent = 0;
    const tied = prev?.line === n.line && prev.syllable === n.syllable;
    const accent = tied ? 0 : word ? 1 : 0.35;
    const call = bold
      ? ["대한으로", "만세", "보전하세"]
      : ["우리나라", "무궁화", "길이"];
    const emphasis =
      accent * (n.line >= 2 ? 1 : 0.7) +
      (call.includes(word) && !tied ? 0.45 : 0);
    const fraction = spent / total[n.line];
    spent += costs[i];
    const effort =
      (bold ? 1.02 : 0.99) +
      (bold ? 0.12 : 0.078) * emphasis -
      (bold ? 0.135 : 0.17) * fraction;
    if (n.midi !== high) {
      const v = plan.segments[n.vowel];
      const rise =
        prev && n.line === prev.line ? Math.sign(n.midi - prev.midi) : 0;
      gestures.push({
        label: "phrase accent",
        t0: v.t0 + 0.024,
        t1: v.t0 + 0.05,
        rampIn: 0.05,
        rampOut: Math.min(0.17, (v.t1 - v.t0) * 0.55),
        strength: 1,
        targets: {
          pitchSt: (bold ? 0.085 : 0.055) * emphasis - 0.085 * rise,
          press: (bold ? 0.19 : 0.075) * emphasis,
        },
      });
    }
    return { ...n, effort };
  });
  for (let line = 0; line < 4; line++) {
    const start = notes.find((n) => n.line === line)!.start;
    const gate = inlets.find((g) => g.t0 < start && g.t1 > start)!.t0;
    const duration = Math.min(gate - 0.067, line === 2 ? 0.51 : 0.41);
    gestures.push({
      label: "inhale",
      t0: gate - 0.055 - duration * 0.62,
      t1: gate - 0.055 - duration * 0.44,
      rampIn: duration * 0.38,
      rampOut: duration * 0.44,
      strength: 2,
      targets: {
        breath: bold ? -0.42 : -0.32,
        abduction: 0.35,
        jaw: 0.78,
        lipAp: 0.84,
        tbY: 6.6,
      },
    });
  }
  for (const g of plan.gestures) {
    const base = g.targets.breath;
    if (base === undefined || g.t1 - g.t0 < 1.6) {
      gestures.push(g);
      continue;
    }
    const group = notes.filter((n) => n.end > g.t0 + 0.01 && n.start < g.t1);
    const split = [
      g.t0,
      ...group
        .slice(1)
        .map((n) => n.start)
        .filter((t) => t > g.t0 + 0.12 && t < g.t1 - 0.12),
      g.t1,
    ];
    for (let j = 0; j < split.length - 1; j++) {
      const first = j === 0,
        last = j === split.length - 2;
      const mid = (split[j] + split[j + 1]) / 2;
      const n =
        group.find((n) => mid >= n.start && mid < n.end) ?? group.at(-1);
      const factor = n && n.midi !== high ? n.effort : 1;
      gestures.push({
        ...g,
        t0: split[j] + (first ? 0 : 0.055),
        t1: split[j + 1] - (last ? 0 : 0.055),
        rampIn: first ? g.rampIn : 0.11,
        rampOut: last ? g.rampOut : 0.11,
        targets: { breath: base * factor },
      });
    }
  }
  return { ...plan, gestures };
}

// After a rest the free oscillator needs several cycles to become
// audible. Start pressure, pitch and the closed lips together so the
// initial nasal is voiced before its vowel. Keep its release on the beat.
function prepareNasal(plan: Plan, voice: BodyName) {
  const lead = voice === "male" ? 0.12 : 0.09;
  const starts = plan.segments.filter(
    (s, i) => s.ipa === "m" && s.t0 - (plan.segments[i - 1]?.t1 ?? 0) > 0.4,
  );
  return {
    ...plan,
    gestures: plan.gestures.map((g) => {
      if (!starts.some((s) => Math.abs(g.t0 - s.t0) < 0.025)) return g;
      if (
        g.label !== "m" &&
        g.label !== "velum" &&
        g.targets.f0 === undefined &&
        g.targets.breath === undefined
      )
        return g;
      return { ...g, t0: g.t0 - lead };
    }),
  };
}

export function performancePlan(
  music: Music,
  voice: BodyName,
  mode: Singer | "original",
  auto: boolean,
  expression: Expression,
) {
  const base =
    mode === "original"
      ? music.plan
      : prepareNasal(breathing(music, mode), voice);
  const plan = auto ? tuneVowels(base, voice) : base;
  return expression === "plain" ? plan : phrasing(music, plan, expression);
}

export function tractAt(model: VoiceModel, take: Utterance, seconds: number) {
  const f = take.frames[Math.round(seconds * 100)]?.t;
  if (
    !f ||
    f.voicing < 0.35 ||
    !take.segments.some(
      (s) => s.kind === "vowel" && seconds >= s.start && seconds < s.end,
    )
  )
    return;
  const pose = VoiceModel.articFromArray(f.artic);
  const [f1, f2] = model.transfer(pose).formants;
  if (!f1 || !f2) return;
  return {
    jaw: pose.jaw,
    tongue: pose.tbY,
    f1: Math.round(f1),
    f2: Math.round(f2),
  };
}
