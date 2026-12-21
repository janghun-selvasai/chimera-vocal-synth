import { expect, test } from "bun:test";
import { initEngine } from "./harness.ts";
import { pitchTrack } from "../src/korean/pitchTrack.ts";
await initEngine();
const { lessonPlan } = await import("../src/korean/lesson.ts");
const { PRESETS } = await import("../src/ui/body.ts");
const opts = { body: PRESETS.female, f0: 205, t0: 0.08 };

test("scrubbing to a decimal frame boundary selects the correct voicing", async () => {
  const { synthesize, playbackAt } =
    await import("../src/korean/synthesize.ts");
  for (const voice of ["male", "female", "child"] as const) {
    const take = await synthesize(
      "살과 쌀이 달라요.",
      false,
      new AbortController().signal,
      voice,
      undefined,
      "studio",
      { mode: "text" },
    );
    expect(playbackAt(take, 0.29).telemetry).toBe(take.frames[29]);
    expect(playbackAt(take, 0.28999).telemetry).toBe(take.frames[28]);
  }
});

test("speech and song share liaison, rests and fortis release, including the coda", () => {
  for (const mode of ["text", "level", "melody", "vibrato"] as const) {
    const { score, lesson } = lessonPlan(
      "옷 안. 옷, 안. 뿔",
      "female",
      opts,
      mode,
    );
    expect(score.segments.map((s) => s.displayIpa ?? s.ipa)).toEqual([
      "o",
      "d",
      "a",
      "n",
      "o",
      "t",
      "a",
      "n",
      "p͈",
      "u",
      "l",
    ]);
    expect(lesson.syllables.map((s) => s.text).join("")).toBe("옷안옷안뿔");
    expect(lesson.syllables[1].first).toBe(1);
    expect(lesson.syllables[2].last).toBe(5);
    expect(score.segments[6].t0 - score.segments[5].t1).toBeGreaterThan(0.1);
    expect(score.gestures.some((g) => g.label === "pressed release")).toBe(
      true,
    );
    if (mode !== "text")
      for (const s of lesson.syllables)
        expect(score.segments[s.nucleus].t0).toBeCloseTo(s.beat!, 5);
  }
});

test("a lesson can change only the tune or only vibrato on a new sentence", () => {
  const versions = (["level", "melody", "vibrato"] as const).map((mode) =>
    lessonPlan("우리 집에 와요!", "female", opts, mode),
  );
  const [level, melody, vibrato] = versions;
  expect(level.lesson.syllables.map((s) => s.beat)).toEqual(
    melody.lesson.syllables.map((s) => s.beat),
  );
  expect(new Set(level.lesson.syllables.map((s) => s.hz)).size).toBe(1);
  expect(
    new Set(melody.lesson.syllables.map((s) => s.hz)).size,
  ).toBeGreaterThan(1);
  expect(vibrato.lesson.syllables).toEqual(melody.lesson.syllables);
  expect(
    vibrato.score.gestures.filter((g) => g.targets.vibrato === undefined),
  ).toEqual(
    melody.score.gestures.filter((g) => g.targets.vibrato === undefined),
  );
  expect(vibrato.score.gestures.some((g) => (g.targets.vibrato ?? 0) > 0)).toBe(
    true,
  );
});
test("output F0 uses actual periodic samples and leaves silence blank", () => {
  for (const hz of [90, 220, 390]) {
    const samples = Float32Array.from({ length: 24000 }, (_, i) =>
      i < 12000 ? 0.2 * Math.sin((2 * Math.PI * hz * i) / 48000) : 0,
    );
    const trace = pitchTrack(samples);
    expect(Math.abs(trace[12] - hz)).toBeLessThan(1);
    expect(trace[40]).toBe(0);
  }
});
