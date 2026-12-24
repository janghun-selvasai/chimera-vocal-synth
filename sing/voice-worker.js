import { initChimera } from "../src/wasm/chimera.ts";
import { renderParts } from "./render.js";

self.onmessage = async ({ data }) => {
  try {
    await initChimera("/chimera.wasm");
    const engine = await import("./engine.js");
    await renderParts(data, engine, new AbortController().signal, (chunk) =>
      self.postMessage(chunk, [chunk.pcm.buffer]),
    );
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
