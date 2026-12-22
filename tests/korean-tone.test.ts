import { test, expect } from "bun:test";
import { initEngine } from "./harness.ts";
import { sungTone } from "../src/korean/sungTone.ts";
await initEngine();
const { anthemScore } = await import("../src/korean/anthem.ts");
const { rehearsal, singerSource } = await import("../src/korean/highNotes.ts");
const { synthesize } = await import("../src/korean/synthesize.ts");

test("anthem vibrato grows within each vowel and can still be turned off", () => {
  const { plan, events } = anthemScore("female");
  const dry = anthemScore("female", false).plan;
  expect(dry.gestures.some((g) => g.targets.vibrato)).toBe(false);
  const other = (p: typeof plan) =>
    p.gestures.filter((g) => g.targets.vibrato === undefined);
  expect(other(plan)).toEqual(other(dry));
  const bends = plan.gestures.filter((g) => g.targets.vibrato);
  expect(bends.length).toBeGreaterThan(20);
  for (const g of bends) {
    const v = plan.segments.find(
      (s) => s.kind === "vowel" && s.t0 <= g.t0 && s.t1 >= g.t0,
    )!;
    expect(g.t0 - g.rampIn).toBeGreaterThan(v.t0 + 0.04);
    expect(g.t0).toBeLessThan(g.t1);
    expect(g.t1 + g.rampOut).toBeCloseTo(v.t1, 5);
    expect(g.strength).toBeCloseTo(0.05);
  }
  expect(events).toHaveLength(57);
});

test("a sung vowel softens high partials without dulling the preceding consonant or rebounding on release", () => {
  const { plan } = anthemScore("female");
  const v = plan.segments.find(
    (s) => s.kind === "vowel" && Math.abs(s.t0 - 21.32) < 0.001,
  )!;
  const tone = sungTone({ ...plan, segments: [v] }, 48000, false);
  const start = Math.round(v.t0 * 48000),
    end = Math.round(v.t1 * 48000);
  const samples = new Float32Array(end + 4800);
  for (let i = start - 4800; i < samples.length; i++)
    samples[i] =
      0.3 * (Math.sin((i * Math.PI) / 60) + Math.sin((i * Math.PI) / 10));
  const input = samples.slice();
  for (let i = start - 4800; i < samples.length; i += 480)
    tone(samples, i, 480, 400, 1);
  expect(samples.slice(start - 4800, start)).toEqual(
    input.slice(start - 4800, start),
  );
  function level(i: number, period: number) {
    let a = 0,
      b = 0;
    for (let j = i; j < i + 480; j++) {
      const phase = (2 * Math.PI * j) / period;
      a += samples[j] * Math.cos(phase);
      b += samples[j] * Math.sin(phase);
    }
    return Math.hypot(a, b) / 240;
  }
  const middle = start + 48000;
  expect(level(middle, 120)).toBeGreaterThan(0.27);
  expect(level(middle, 20)).toBeLessThan(0.19);
  expect(level(end + 480, 120)).toBeLessThan(0.13);
  expect(level(end + 480, 120)).toBeLessThanOrEqual(
    level(end - 480, 120) + 0.003,
  );
});

test("streamed sung audio is final when delivered and both pressure conditions share one timbre", async () => {
  const voice = "female";
  const { plan } = rehearsal(anthemScore(voice), 0, "trained");
  const source = singerSource(voice);
  const chunks: Float32Array<ArrayBuffer>[] = [];
  let ready = 0;
  const take = await synthesize(
    plan,
    false,
    new AbortController().signal,
    voice,
    source,
    "studio",
    undefined,
    (partial, n) => {
      chunks.push(partial.samples.slice(ready, n));
      ready = n;
    },
  );
  expect(ready).toBeGreaterThan(0);
  let offset = 0;
  for (const chunk of chunks) {
    expect(take.samples.slice(offset, offset + chunk.length)).toEqual(chunk);
    offset += chunk.length;
  }
  expect(take.samples.every((x) => Number.isFinite(x) && Math.abs(x) < 1)).toBe(
    true,
  );
  expect(take.frames.length).toBe(Math.ceil(take.samples.length / 480) + 1);
  expect(singerSource(voice, "original").folds).toBeUndefined();
  expect(singerSource(voice, "beginner")).toEqual(source);
}, 15000);
