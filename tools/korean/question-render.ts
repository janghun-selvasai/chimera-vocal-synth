// bun tools/korean/question-render.ts <local evaluation directory> [candidates]
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { initEngine } from "../../tests/harness.ts";
import { writeWav } from "../lib/wav.ts";
import type { SpeechFit } from "../../src/korean/speechFit.ts";
await initEngine();
const { synthesize } = await import("../../src/korean/synthesize.ts");
const root = process.argv[2];
const grid: Record<string, SpeechFit> = process.argv[3]
  ? JSON.parse(readFileSync(join(root, "candidates.json"), "utf8"))
  : { base: { offsets: [0, 0, 0, 0], duration: 1, articulation: false } };
for (const [name, fit] of Object.entries(grid)) {
  const folder = join(root, name);
  mkdirSync(folder, { recursive: true });
  for (const voice of ["male", "female", "child"] as const) {
    const take = await synthesize(
      "같이 먹어?",
      false,
      new AbortController().signal,
      voice,
      undefined,
      "studio",
      { mode: "text", fit },
    );
    writeWav(join(folder, voice + ".wav"), [take.samples], take.rate);
    const spans = take.segments
      .filter((s) => s.kind === "vowel")
      .map((s) => [s.start, s.end]);
    writeFileSync(join(folder, voice + ".json"), JSON.stringify(spans));
  }
}
