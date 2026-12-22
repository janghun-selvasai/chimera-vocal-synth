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
