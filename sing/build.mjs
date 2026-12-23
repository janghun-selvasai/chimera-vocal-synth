import { build } from "esbuild";
import { mkdir, copyFile, rm } from "node:fs/promises";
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
await rm("dist/assets", { recursive: true, force: true });
await build({
  ...common,
  entryPoints: ["app.js"],
  outdir: "dist/assets",
  splitting: true,
  external: ["*.wasm?url"],
});
for (const path of [
  "index.html",
  "style.css",
  "_headers",
  "icon.svg",
  "og.png",
])
  await copyFile(path, "dist/assets/" + path);
await copyFile(
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "dist/assets/pdf.worker.min.js",
);
await copyFile("../src/wasm/chimera.wasm", "dist/assets/chimera.wasm");
