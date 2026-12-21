import { test, expect } from "bun:test";
import { initEngine } from "./harness.ts";
await initEngine();
const { lessonPlan } = await import("../src/korean/lesson.ts");
const { anthemScore, beat, lines, lineStart } =
  await import("../src/korean/anthem.ts");
const { PRESETS } = await import("../src/ui/body.ts");
const { synthesize } = await import("../src/korean/synthesize.ts");

const speak = (text: string) =>
  lessonPlan(text, "male", { body: PRESETS.male, f0: 112, t0: 0.08 }, "text");

test("a linked ㄹ→ㄷ closes the side channel before release but a rest breaks the link", async () => {
  const { score } = speak("물도 마셔요.");
  expect(
    score.gestures.some((g) => g.label === "d" && g.targets.lateral === 0),
  ).toBe(true);
  for (const phrase of ["물, 도 마셔요.", "우리 둘이.", "물로 가요."]) {
    expect(
      speak(phrase).score.gestures.some((g) => g.targets.lateral === 0),
    ).toBe(false);
  }
  for (const voice of ["male", "female", "child"] as const) {
    const take = await synthesize(
      "별들이 보여?",
      false,
      new AbortController().signal,
      voice,
      undefined,
      "studio",
      { mode: "text" },
    );
    const d = take.segments.find((s) => s.ipa === "d")!;
    const seal = take.frames.filter(
      ({ t }) =>
        t.clock >= d.start && t.clock < d.end && Math.min(...t.orAreas) < 0.03,
    );
    expect(seal.length).toBeGreaterThanOrEqual(2);
  }
});
test("phrase effort stays inside longer speech and respects the release cues", () => {
  const { score } = speak("뿔, 뿔이 보여?");
  const cues = score.gestures.filter((g) => g.label === "effort");
  expect(cues.length).toBe(4);
  expect(cues.every((g) => g.t0 > score.segments[2].t1)).toBe(true);
  expect(
    score.gestures.filter((g) => g.label === "pressed release").length,
  ).toBe(2);
  expect(speak("불, 풀, 뿔.").lesson.conversational).toBe(false);
  expect(score.gestures.every((g) => g.t1 > g.t0)).toBe(true);
});
test("anthem: 52 syllables, 57 attacks on the score, four quarter rests, no new onset in a slur", () => {
  const { plan, events } = anthemScore("male");
  expect(lines.join("").replaceAll(" ", "").length).toBe(52);
  expect(events.length).toBe(57);
  expect(events.slice(0, 4).map((e) => e.midi)).toEqual([50, 55, 54, 52]);
  const high = anthemScore("female", false);
  const child = anthemScore("child");
  expect(high.events.map((e) => e.midi)).toEqual(
    events.map((e) => e.midi + 12),
  );
  expect(child.events.map((e) => e.start)).toEqual(events.map((e) => e.start));
  expect(anthemScore("male", false).plan.segments).toEqual(plan.segments);
  for (let i = 0; i < 4; i++) {
    const row = events.filter((e) => e.line === i);
    expect(row[0].start).toBeCloseTo(lineStart(i), 6);
    expect(row.at(-1)!.end + beat).toBeCloseTo(lineStart(i + 1), 6);
    expect(new Set(row.map((e) => e.syllable)).size).toBe(
      lines[i].replaceAll(" ", "").length,
    );
  }
  let held = 0;
  for (const [i, e] of events.entries()) {
    expect(plan.segments[e.vowel].t0).toBeCloseTo(e.start, 5);
    if (
      events[i - 1]?.syllable === e.syllable &&
      events[i - 1].line === e.line
    ) {
      expect(e.vowel).toBe(events[i - 1].vowel + 1);
      expect(plan.segments[e.vowel].ipa).toBe(plan.segments[e.vowel - 1].ipa);
      held++;
    }
  }
  expect(held).toBe(5);
});

test("studio changes the fold pulse for speech and song without moving the score", async () => {
  const signal = new AbortController().signal;
  for (const mode of ["text", "melody"] as const) {
    const { score } = lessonPlan(
      "아",
      "female",
      { body: PRESETS.female, f0: 205, t0: 0.08 },
      mode,
    );
    const render = (condition: "clear" | "studio") =>
      synthesize(score, false, signal, "female", undefined, condition);
    const original = await render("clear");
    const studio = await render("studio");
    expect(studio.segments).toEqual(original.segments);
    expect(studio.samples.length).toBe(original.samples.length);
    expect(studio.samples.every(Number.isFinite)).toBe(true);
    expect(
      studio.frames.some(
        ({ t }, i) =>
          t.voicing > 0.8 &&
          t.glottalArea.some(
            (area, j) =>
              Math.abs(area - original.frames[i].t.glottalArea[j]) > 0.005,
          ),
      ),
    ).toBe(true);
  }
});
