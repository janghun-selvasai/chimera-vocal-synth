import { initChimera } from "../src/wasm/chimera.ts";
import { sections } from "./sections.js";

self.onmessage = async ({ data: { score, voice, shift, style, length } }) => {
  try {
    await initChimera("/chimera.wasm");
    const { makePlan, sing } = await import("./engine.js");
    const signal = new AbortController().signal;
    let sent = 0,
      frame = 0;
    for (const { notes, start, end } of sections(score, length)) {
      const plan = makePlan({ ...score, notes }, voice, shift, style);
      const base = start ? start - 15360 : 0; // discard the inner 320 ms warm-up
      function send(take, n, final = false) {
        const until = final ? end : Math.min(base + n, end);
        if (until === sent || (!final && until - sent < 9600)) return;
        const pcm = new Float32Array(until - sent);
        // Local and cumulative duration sums can differ by one rounded sample.
        if (until - base > take.samples.length + 1)
          throw Error("곡 길이와 합성 길이가 달라요.");
        pcm.set(take.samples.subarray(sent - base, until - base));
        // Only touch a join between independent engine instances, never
        // individual stream buffers or page boundaries.
        for (let i = 0; i < pcm.length; i++) {
          if (start && sent + i < start + 240)
            pcm[i] *= (sent + i - start) / 240;
          if (end < length && sent + i >= end - 240)
            pcm[i] *= (end - sent - i - 1) / 240;
        }
        const frames = [];
        while (frame * 480 <= until) {
          const local = Math.round((frame * 480 - base) / 480);
          const f = take.frames[local];
          if (!f) break;
          // The 2D stage needs flow, pressure and pose but no scope history.
          delete f.t.glottalArea;
          delete f.t.glottalFlow;
          delete f.t.active;
          frames.push(f);
          take.frames[local] = null;
          frame++;
        }
        self.postMessage({ offset: sent, pcm, frames }, [pcm.buffer]);
        sent = until;
      }
      const result = await sing(plan, voice, signal, send);
      send(result, result.samples.length, true);
    }
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
