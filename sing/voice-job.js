import { renderParts } from "./render.js";

// Tabs can stay open through multiple deploys. If no PCM has been sent,
// we can still use the engine already loaded by the mouth view. Never
// replay an emitted prefix or disguise a score error as a load failure.
export async function runVoice(input, engine, signal, emit) {
  signal.throwIfAborted();
  let started = false;
  try {
    await new Promise((resolve, reject) => {
      const worker = new Worker("/voice-worker.js", { type: "module" });
      function finish(error) {
        signal.removeEventListener("abort", abort);
        worker.terminate();
        if (error) reject(error);
        else resolve();
      }
      const abort = () => finish(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      worker.onerror = (event) => {
        event.preventDefault();
        finish(Error("합성이 중단됐어요. 다시 재생해 주세요."));
      };
      worker.onmessage = ({ data }) => {
        started = true;
        if (data.error) return finish(Error(data.error));
        try {
          emit(data);
          if (data.offset + data.pcm.length >= (input.until ?? input.length))
            finish();
        } catch (e) {
          finish(e);
        }
      };
      try {
        worker.postMessage(input);
      } catch (e) {
        finish(e);
      }
    });
  } catch (e) {
    signal.throwIfAborted();
    if (started) throw e;
    await renderParts(input, engine, signal, emit);
  }
}
