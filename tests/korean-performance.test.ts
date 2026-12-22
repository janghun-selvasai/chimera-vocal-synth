import { expect, test } from "bun:test";
import { initEngine } from "./harness.ts";
await initEngine();
const { anthemScore } = await import("../src/korean/anthem.ts");
const { performancePlan, tuneVowels, tractAt } =
  await import("../src/korean/performance.ts");
const { rehearsal, singerSource } = await import("../src/korean/highNotes.ts");
const { VoiceModel } = await import("../src/ui/analysis.ts");
const { PRESETS } = await import("../src/ui/body.ts");
const { synthesize } = await import("../src/korean/synthesize.ts");
const { colorPlan, colorTension } = await import("../src/korean/voiceColor.ts");
const { inspectLesson } = await import("../src/korean/foldLesson.ts");
const { lessonPlan } = await import("../src/korean/lesson.ts");
const { call } = await import("../src/wasm/chimera.ts");
const signal = new AbortController().signal;
const voices = ["male", "female", "child"] as const;

test("expression preserves note timing, reserves the three high pressure cues and draws breath four times", () => {
  for (const voice of voices) {
    const music = anthemScore(voice);
    const clean = structuredClone(music.plan);
    expect(performancePlan(music, voice, "original", false, "plain")).toEqual(
      clean,
    );
    for (const style of ["original", "trained", "beginner"] as const) {
      for (const expr of ["lyric", "bold"] as const) {
        const plan = performancePlan(music, voice, style, true, expr);
        expect(plan.segments).toEqual(clean.segments);
        expect(plan.end).toBe(clean.end);
        const breaths = plan.gestures.filter(
          (g) => g.targets.breath !== undefined,
        );
        expect(breaths.filter((g) => g.targets.breath! < 0)).toHaveLength(4);
        expect(
          plan.gestures.every(
            (g) => g.t0 >= 0 && g.t1 >= g.t0 && g.rampIn >= 0 && g.rampOut >= 0,
          ),
        ).toBe(true);
        if (style !== "original")
          expect(
            breaths.filter(
              (g) =>
                g.targets.breath === (style === "trained" ? 5.35 : 7.35) / 8,
            ),
          ).toHaveLength(3);
      }
    }
    expect(music.plan).toEqual(clean);
  }
});
test("the tuned '느' in the actual waveform has a more open jaw and higher first resonance", async () => {
  const v = "female",
    model = new VoiceModel(PRESETS[v], 48000);
  try {
    const { plan } = rehearsal(anthemScore(v), 0, "trained");
    const tuned = tuneVowels(plan, v);
    const a = await synthesize(
      plan,
      false,
      signal,
      v,
      singerSource(v),
      "studio",
    );
    const b = await synthesize(
      tuned,
      false,
      signal,
      v,
      singerSource(v),
      "studio",
    );
    expect(a.samples).not.toEqual(b.samples);
    expect(a.segments).toEqual(b.segments);
    const first = tractAt(model, a, 1.59)!,
      second = tractAt(model, b, 1.59)!;
    expect(second.jaw).toBeGreaterThan(first.jaw + 0.1);
    expect(second.tongue).toBeLessThan(first.tongue);
    expect(second.f1).toBeGreaterThan(first.f1 + 40);
    expect(Math.abs(second.f2 / first.f2 - 1)).toBeLessThan(0.16);
  } finally {
    model.dispose();
  }
}, 25000);
test("breath intake produces negative pressure followed by voiced singing", async () => {
  const full = performancePlan(
    anthemScore("male"),
    "male",
    "original",
    true,
    "lyric",
  );
  const take = await synthesize(
    { ...full, end: 1 },
    false,
    signal,
    "male",
    singerSource("male", "original"),
    "studio",
  );
  expect(take.frames.some(({ t }) => t.clock < 0.2 && t.pLung < -0.3)).toBe(
    true,
  );
  expect(take.samples.slice(0, 8000).some((x) => Math.abs(x) > 0.0002)).toBe(
    true,
  );
  expect(take.frames[55].t.voicing).toBeGreaterThan(0.5);
}, 10000);

for (const tone of ["mix", "nasal", "airy", "pressed", "vibrato"] as const)
  test(
    "measured change and return on held 아 / " + tone,
    async () => {
      const take = await synthesize(
        "아",
        false,
        signal,
        "male",
        {
          f0: 112,
          shapePlan: (plan) => colorPlan(plan, "male", tone, 0.6, 0.32),
          folds: {
            mechanical: true,
            pressure: 7.2,
            mass: 1,
            tension: 1,
            contact: 0,
            vibratoRate: 5.5,
            shapeTension:
              tone === "mix" || tone === "pressed"
                ? colorTension(0.6, tone === "pressed")
                : undefined,
          },
        },
        "studio",
        { mode: "level" },
      );
      const { series } = inspectLesson(take);
      const read = (at: number) => {
        const part = series.slice(at - 10, at + 10);
        const h = part.map((s) => s.hz);
        if (tone === "nasal") return take.frames[at].t.velumPort;
        if (tone === "vibrato") return Math.max(...h) - Math.min(...h);
        if (tone === "airy") {
          let sum = 0;
          for (let i = (at - 10) * 480 + 3; i < (at + 10) * 480; i += 4)
            sum += take.foldTrace![i];
          return sum / 2400;
        }
        return part.reduce((a, b) => a + b.contact / 20, 0);
      };
      const [before, mid, after] = [140, 211, 284].map(read);
      expect(take.samples.every(Number.isFinite)).toBe(true);
      const step = {
        mix: -0.025,
        pressed: 0.012,
        nasal: 0.2,
        airy: 100,
        vibrato: 1.5,
      }[tone];
      expect((mid - before) / step).toBeGreaterThan(1);
      expect(Math.abs(after - before)).toBeLessThan(Math.abs(step));
    },
    15000,
  );

test("speech fitting preserves onset distinctions, phrase breaks and protects the aspirated vowel", () => {
  const voice = "male",
    options = {
      body: PRESETS.male,
      t0: 0.08,
      f0: call<{ f0: number }>("koSpeaker", { body: voice }).f0,
    };
  const score = (s: string) => lessonPlan(s, voice, options, "text").score;
  const short = score("불, 풀, 뿔.");
  expect(short.gestures.some((g) => g.label === "anticipation")).toBe(false);
  const question = score("같이 먹어?");
  expect(question.end).toBeLessThan(score("같이 먹어.").end);
  expect(question.segments[1].t1 - question.segments[1].t0).toBeGreaterThan(
    0.105,
  );
  expect(question.gestures.some((g) => g.label === "anticipation")).toBe(true);
  expect(
    score("같이, 먹어?").gestures.some((g) => g.label === "anticipation"),
  ).toBe(false);
  const s = score("살과 쌀이 달라요.").segments.filter((s) => s.ipa === "s");
  expect(s.map((x) => x.displayIpa ?? x.ipa)).toEqual(["s", "s͈"]);
});
test("a preceding lateral closes ahead of the voiced affricate and the side channel stays open across a pause", async () => {
  const take = await synthesize(
    "국물 좀 더 줄까요?",
    false,
    signal,
    "child",
    undefined,
    "studio",
    { mode: "text" },
  );
  const segment = take.segments.find((s) => s.ipa === "dʑ")!;
  expect(
    take.frames.some(
      ({ t }) =>
        t.clock >= segment.start &&
        t.clock < segment.end &&
        Math.min(...t.orAreas) < 0.03,
    ),
  ).toBe(true);
  const paused = lessonPlan(
    "국물, 좀 더 줄까요?",
    "child",
    { body: PRESETS.child, t0: 0.08, f0: 285 },
    "text",
  );
  expect(
    paused.score.gestures.some(
      (g) => g.label === "dʑ" && g.targets.lateral === 0,
    ),
  ).toBe(false);
}, 15000);

test("a freely oscillating singer voices the nasal of 무 before the beat after inhaling", async () => {
  const voice = "male";
  const full = performancePlan(
    anthemScore(voice),
    voice,
    "trained",
    true,
    "lyric",
  );
  const offset = 23.5;
  const at = full.segments.find((s) => s.ipa === "m" && s.t0 > 24)!;
  const clip = {
    end: 1.2,
    gestures: full.gestures
      .filter((g) => g.t0 >= offset && g.t0 < offset + 1.2)
      .map((g) => ({ ...g, t0: g.t0 - offset, t1: g.t1 - offset })),
    segments: full.segments
      .filter((s) => s.t0 >= offset && s.t0 < offset + 1.2)
      .map((s) => ({ ...s, t0: s.t0 - offset, t1: s.t1 - offset })),
  };
  const take = await synthesize(
    clip,
    false,
    signal,
    voice,
    singerSource(voice),
    "studio",
  );
  const nasal = take.frames.filter(
    ({ t }) =>
      t.clock >= at.t0 - offset &&
      t.clock < at.t1 - offset &&
      t.voicing > 0.35 &&
      t.velumPort > 0.1,
  );
  expect(nasal.length).toBeGreaterThanOrEqual(3);
}, 10000);
