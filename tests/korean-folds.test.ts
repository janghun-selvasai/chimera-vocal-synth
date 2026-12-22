import { expect, test } from "bun:test";
import { initEngine } from "./harness.ts";
await initEngine();
const { synthesize } = await import("../src/korean/synthesize.ts");
const signal = new AbortController().signal;
const options = { pressure: 7.2, tension: 1, mass: 1, contact: 0 };
for (const mode of ["text", "melody"] as const) {
  test(
    "two mass: sample the real port, preserve the reference PCM and " +
      mode +
      " timing",
    async () => {
      const render = (mechanical?: boolean) =>
        synthesize(
          "아",
          false,
          signal,
          "female",
          mechanical === undefined
            ? undefined
            : { f0: 205, folds: { mechanical, ...options } },
          "studio",
          { mode },
        );
      const plain = await render(),
        fixed = await render(false),
        pair = await render(true);
      expect(plain.samples.every((x, i) => x === fixed.samples[i])).toBe(true);
      expect(pair.segments).toEqual(plain.segments);
      expect(pair.samples.length).toBe(plain.samples.length);
      expect(
        pair.samples.some((x, i) => Math.abs(x - plain.samples[i]) > 0.05),
      ).toBe(true);
      const data = pair.foldTrace!;
      expect(data.length).toBe(Math.ceil(pair.samples.length / 4) * 4);
      expect(data.every(Number.isFinite)).toBe(true);
      expect(
        data.some((x, i) => i % 4 === 0 && Math.abs(x - data[i + 1]) > 0.1),
      ).toBe(true);
      expect(data.some((x, i) => i % 4 === 2 && x > 0.04)).toBe(true);
      expect(data.some((x, i) => i % 4 === 3 && x > 10)).toBe(true);
      expect(pair.frames.some(({ t }) => t.voicing > 0.8 && t.f0 > 100)).toBe(
        true,
      );
    },
  );
}
test("zero lung pressure leaves the sustained vowel unvoiced", async () => {
  const take = await synthesize(
    "아",
    false,
    signal,
    "male",
    { f0: 112, folds: { ...options, mechanical: true, pressure: 0 } },
    "studio",
    { mode: "level" },
  );
  const steady = take.frames.filter(({ t }) => t.clock > 0.5 && t.clock < 1);
  expect(steady.length).toBeGreaterThan(40);
  expect(steady.every(({ t }) => t.voicing < 0.01 && t.f0 === 0)).toBe(true);
  expect(
    take.samples.slice(24000, 48000).every((x) => Math.abs(x) < 0.0001),
  ).toBe(true);
});

const {
  foldLesson,
  inspectLesson,
  compareWindows,
  registerShape,
  checkpoints,
  breathStart,
  excerpt,
} = await import("../src/korean/foldLesson.ts");
function renderLesson(
  body: "male" | "female" | "child",
  change = true,
  attack = 0.32,
  pressure = 7.2,
) {
  return synthesize(
    "아",
    false,
    signal,
    body,
    {
      f0: { male: 112, female: 205, child: 285 }[body],
      folds: {
        ...options,
        mechanical: true,
        pressure,
        shapeTension: change ? registerShape : undefined,
      },
      shapePlan: (p) => foldLesson(p, body, change, attack),
    },
    "studio",
    { mode: "level" },
  );
}
for (const body of ["male", "female", "child"] as const) {
  test(
    "contact recovers at a sustained pitch, " + body,
    async () => {
      const change = await renderLesson(body);
      const report = inspectLesson(change);
      expect(report.peak!).toBeGreaterThan(breathStart);
      expect(report.touch!).toBeGreaterThan(report.peak!);
      expect(report.touch! - report.peak!).toBeLessThan(0.025);
      const [before, middle, after] = checkpoints.map(
        (t) => report.series[Math.round(t * 100)],
      );
      expect(before.contact - middle.contact).toBeGreaterThan(0.1);
      expect(Math.abs(before.contact - after.contact)).toBeLessThan(0.05);
      expect(Math.abs(middle.hz / before.hz - 1)).toBeLessThan(0.025);
      const pristine = change.samples.slice();
      const comparison = compareWindows(change)!;
      const size = Math.round(excerpt * change.rate);
      const power = (offset: number) =>
        comparison.samples
          .slice(offset, offset + size)
          .reduce((sum, x) => sum + x * x, 0);
      expect(
        power(0) / power(Math.round(change.rate * (excerpt + 0.08))),
      ).toBeCloseTo(1, 5);
      expect(comparison.samples.every((x) => Math.abs(x) <= 0.801)).toBe(true);
      expect(change.samples.every((x, i) => x === pristine[i])).toBe(true);
      if (body === "male") {
        const hold = await renderLesson(body, false);
        expect(
          hold.samples.slice(0, 72000).every((x, i) => x === change.samples[i]),
        ).toBe(true);
        expect(inspectLesson(hold).series[211].contact).toBeGreaterThan(
          middle.contact + 0.1,
        );
      }
    },
    30000,
  );
}
test("faster pressure ramp brings onset forward; silent posture changes are not voicing", async () => {
  const quick = inspectLesson(await renderLesson("male", true, 0.035));
  expect(quick.peak!).toBeLessThan(breathStart + 0.12);
  const silent = await renderLesson("male", true, 0.32, 0);
  expect(inspectLesson(silent).peak).toBeUndefined();
  expect(inspectLesson(silent).touch).toBeUndefined();
  expect(compareWindows(silent)).toBeUndefined();
}, 30000);
