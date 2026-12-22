import { expect, test } from "bun:test";
import { initEngine } from "./harness.ts";
import {
  inspectBreak,
  pressurePlan,
  holds,
} from "../src/korean/breakLesson.ts";
await initEngine();
const { synthesize } = await import("../src/korean/synthesize.ts");
const { call } = await import("../src/wasm/chimera.ts");
const run = (
  body: "male" | "female" | "child",
  pressure = 7.2,
  modes: "body" | "competing" = "competing",
) =>
  synthesize(
    "아",
    false,
    new AbortController().signal,
    body,
    {
      f0: call<{ f0: number }>("koSpeaker", { body }).f0,
      folds: {
        mechanical: true,
        modes,
        mass: 1,
        tension: 1,
        contact: 0,
        pressure,
      },
      shapePlan: (plan) => {
        const result = pressurePlan(plan);
        expect(result.gestures.filter((g) => g.targets.f0)).toHaveLength(1);
        expect(
          result.gestures.every(
            (g) =>
              g.targets.pitchSt === undefined && g.targets.press === undefined,
          ),
        ).toBe(true);
        return result;
      },
    },
    "studio",
    { mode: "level" },
  );

for (const body of ["male", "female", "child"] as const) {
  test(
    "pressure reversal leaves a different period on the same plateau: " + body,
    async () => {
      const take = await run(body);
      const { frames, events, up, down } = inspectBreak(take);
      expect(events).toHaveLength(2);
      expect(up!.pressure).toBeGreaterThan(down!.pressure + 1);
      const [low, high] = holds.map((t) => frames[Math.round(t * 100)]);
      expect(Math.abs(low.pressure - high.pressure)).toBeLessThan(0.01);
      expect(high.hz / low.hz).toBeGreaterThan(1.4);
      expect(high.share - low.share).toBeGreaterThan(0.85);
      // Count upward crossings in the actual lower opening, independently of
      // both the modal diagnostics and the internal period measurement.
      const data = take.foldTrace!;
      const count = holds.map((t) => {
        let n = 0;
        for (
          let i = Math.round((t - 0.1) * 12000);
          i < Math.round((t + 0.1) * 12000);
          i++
        )
          if (data[i * 4] <= 0.32 && data[i * 4 + 4] > 0.32) n++;
        return n * 5;
      });
      expect(Math.abs(count[0] - low.hz)).toBeLessThan(6);
      expect(Math.abs(count[1] - high.hz)).toBeLessThan(6);
    },
    20000,
  );
}
test("jump time follows pressure, not a scheduled note or a silence", async () => {
  const standard = inspectBreak(await run("male"));
  const louder = inspectBreak(await run("male", 8));
  expect(louder.up!.time).toBeLessThan(standard.up!.time - 0.08);
  expect(louder.down!.time).toBeGreaterThan(standard.down!.time + 0.06);
  const control = inspectBreak(await run("male", 7.2, "body"));
  expect(control.events).toHaveLength(0);
  expect(control.frames.map((f) => f.pressure)).toEqual(
    standard.frames.map((f) => f.pressure),
  );
  for (const p of [0, 5]) {
    const result = await run("male", p);
    expect(inspectBreak(result).events).toHaveLength(0);
    // Frame zero is the unrendered source preset (110 Hz, no voicing).
    if (!p) {
      expect(result.frames.every(({ t }) => t.voicing === 0)).toBe(true);
      expect(result.frames.slice(1).every(({ t }) => t.f0 === 0)).toBe(true);
    }
  }
}, 35000);
