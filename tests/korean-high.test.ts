import { test, expect } from "bun:test";
import { initEngine } from "./harness.ts";
await initEngine();
const { anthemScore, lines } = await import("../src/korean/anthem.ts");
const {
  breathing,
  highNotes,
  matchPair,
  measureHigh,
  phrases,
  rehearsal,
  singerSource,
  styles,
} = await import("../src/korean/highNotes.ts");
const { synthesize } = await import("../src/korean/synthesize.ts");

test("only pressure differs between the two readings of the same 57 notes", () => {
  for (const voice of ["male", "female", "child"] as const)
    for (const vibrato of [false, true]) {
      const music = anthemScore(voice, vibrato);
      const peaks = highNotes(music);
      expect(music.events).toHaveLength(57);
      expect(
        peaks.map((n) => lines[n.line].replaceAll(" ", "")[n.syllable]),
      ).toEqual(["하", "천", "대"]);
      const original = structuredClone(music.plan);
      for (const singer of styles) {
        const plan = breathing(music, singer);
        expect(plan.segments).toEqual(original.segments);
        expect(plan.end).toBe(original.end);
        expect(
          plan.gestures.filter((g) => g.targets.breath === undefined),
        ).toEqual(
          original.gestures.filter((g) => g.targets.breath === undefined),
        );
      }
      expect(music.plan).toEqual(original);
      for (const [i, phrase] of phrases.entries()) {
        const a = rehearsal(music, i, "trained"),
          b = rehearsal(music, i, "beginner");
        expect(a.plan.segments).toEqual(b.plan.segments);
        expect(
          a.plan.gestures.filter((g) => g.targets.breath === undefined),
        ).toEqual(
          b.plan.gestures.filter((g) => g.targets.breath === undefined),
        );
        expect(a.plan.segments.at(-1)!.ipa).toBe(i === 2 ? "m" : "i");
        expect(
          a.plan.gestures.every(
            (g) => g.t1 >= g.t0 && g.rampIn >= 0 && g.rampOut >= 0,
          ),
        ).toBe(true);
        expect(
          [...new Set(a.notes.map((n) => n.syllable))]
            .map((j) => lines[phrase.line].replaceAll(" ", "")[j])
            .join(""),
        ).toBe(phrase.words.replaceAll(" ", ""));
      }
    }
});
for (const [i, body] of (["male", "female", "child"] as const).entries()) {
  test(
    "high note flips and recovers only with excess pressure: " + body,
    async () => {
      const music = anthemScore(body, i !== 1);
      const takes = [];
      for (const key of styles) {
        const p = rehearsal(music, i, key);
        const take = await synthesize(
          p.plan,
          false,
          new AbortController().signal,
          body,
          singerSource(body),
          "studio",
        );
        takes.push(take);
        const stats = measureHigh(take, p);
        const peak = stats.peak / p.high.hz;
        expect(stats.deviating).toBeGreaterThanOrEqual(
          key === "trained" ? 0 : 100,
        );
        if (key === "trained") {
          expect(stats.deviating).toBe(0);
          expect(Math.abs(peak - 1)).toBeLessThan(0.05);
        } else {
          expect(peak).toBeGreaterThan(1.35);
          expect(peak).toBeLessThan(1.7);
          const following = p.notes[p.notes.indexOf(p.high) + 1];
          const j = Math.round((following.start - p.start + 0.2) * 100);
          expect(take.edgeShare![j]).toBeLessThan(0.2);
          expect(Math.abs(take.frames[j].t.f0 / following.hz - 1)).toBeLessThan(
            0.06,
          );
        }
      }
      expect(takes[0].samples.length).toBe(takes[1].samples.length);
      const gains = matchPair(takes);
      const power = gains.map(
        (a) => a.reduce((sum, x) => sum + x * x, 0) / a.length,
      );
      expect(power[0] / power[1]).toBeCloseTo(1, 5);
      expect(gains.every((a) => a.every((x) => Math.abs(x) < 0.821))).toBe(
        true,
      );
    },
    30000,
  );
}
