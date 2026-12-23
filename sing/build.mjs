import { build } from "esbuild";
import { mkdir, copyFile, rm, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const common = {
  absWorkingDir: process.cwd(),
  bundle: true,
  minify: true,
  legalComments: "linked",
  target: "es2022",
  format: "esm",
};
await mkdir("dist", { recursive: true });
await build({
  ...common,
  entryPoints: ["worker.js"],
  outfile: "dist/index.js",
  platform: "browser",
  external: ["node:*"],
});
if (process.argv.includes("--worker")) process.exit();
// Embed only the SMuFL symbols used by the staff, including in offline video frames.
const { default: opentype } = await import("opentype.js");
const dir = "node_modules/@vexflow-fonts/bravura/";
const font = opentype.loadSync(dir + "bravura.otf");
const glyphs = {};
for (const code of [
  0xe050,
  0xe0a2,
  0xe0a3,
  0xe0a4,
  0xe260,
  0xe261,
  0xe262,
  0xe263,
  0xe264,
  0xe240,
  0xe241,
  0xe242,
  0xe243,
  0xe244,
  0xe245,
  0xe4e3,
  0xe4e4,
  0xe4e5,
  0xe4e6,
  0xe4e7,
  0xe4e8,
  ...Array.from({ length: 10 }, (_, i) => 0xe080 + i),
]) {
  const g = font.charToGlyph(String.fromCodePoint(code));
  glyphs[code] = g.getPath(0, 0, 40).toPathData(2);
}
await rm("dist/assets", { recursive: true, force: true });
const worker = await build({
  ...common,
  entryPoints: ["melody-worker.js", "voice-worker.js"],
  external: ["*.wasm?url"],
  entryNames: "[name]-[hash]",
  metafile: true,
  outdir: "dist/assets",
});
const workerPath = (name) =>
  Object.keys(worker.metafile.outputs)
    .find((k) => k.includes("/" + name + "-") && k.endsWith(".js"))
    .split("/")
    .at(-1);
const bundle = await build({
  ...common,
  entryNames: "[name]-[hash]",
  metafile: true,
  entryPoints: ["app.js"],
  define: {
    __MELODY_WORKER__: JSON.stringify("/" + workerPath("melody-worker")),
    __VOICE_WORKER__: JSON.stringify("/" + workerPath("voice-worker")),
    __MUSIC_GLYPHS__: JSON.stringify(glyphs),
  },
  outdir: "dist/assets",
  splitting: true,
  external: ["*.wasm?url"],
});
await copyFile(dir + "LICENSE.txt", "dist/assets/music-symbols.LICENSE.txt");
const app = Object.keys(bundle.metafile.outputs).find((k) =>
  /\/app-[^/]+\.js$/.test(k),
);
if (!app) throw Error("Missing browser entry");
await writeFile(
  "dist/assets/index.html",
  (await readFile("index.html", "utf8")).replace(
    "/app.js",
    "/" + app.split("/").at(-1),
  ),
);
for (const path of ["style.css", "_headers", "icon.svg", "og.png"])
  await copyFile(path, "dist/assets/" + path);
await copyFile(
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "dist/assets/pdf.worker.min.js",
);
await copyFile("../src/wasm/chimera.wasm", "dist/assets/chimera.wasm");
