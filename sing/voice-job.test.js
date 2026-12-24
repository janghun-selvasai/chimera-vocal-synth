import test from "node:test";
import assert from "node:assert/strict";
import worker from "./worker.js";
import { runVoice } from "./voice-job.js";

test("open tabs retain their voice entry point after a deploy", async () => {
  const env = {
    ASSETS: { fetch: async (req) => new Response(new URL(req.url).pathname) },
  };
  for (const [source, target] of [
    ["/voice-worker-64T4LHCC.js", "/voice-worker.js"],
    ["/voice-worker-T45OXCOQ.js", "/voice-worker.js"],
    ["/voice-worker.js", "/voice-worker.js"],
    ["/other-worker-64T4LHCC.js", "/other-worker-64T4LHCC.js"],
  ]) {
    const result = await worker.fetch(
      new Request("https://sing.huny.dev" + source),
      env,
    );
    assert.equal(await result.text(), target);
  }
});

const input = { score: { notes: [], bpm: 120 }, length: 4 };
const signal = () => new AbortController().signal;
function stubWorker(t, post) {
  const original = globalThis.Worker;
  t.after(() => {
    if (original) globalThis.Worker = original;
    else delete globalThis.Worker;
  });
  globalThis.Worker = class {
    constructor(url) {
      assert.equal(url, "/voice-worker.js");
    }
    terminate() {}
    postMessage() {
      queueMicrotask(() => post(this));
    }
  };
}
const fail = (w) => w.onerror({ preventDefault() {} });
test("a missing worker falls back once to the loaded engine and delivers the final block", async (t) => {
  stubWorker(t, fail);
  let calls = 0;
  const delivered = [];
  await runVoice(
    { ...input, score: { notes: [{ beats: 1 }], bpm: 120 } },
    {
      makePlan() {
        calls++;
      },
      async sing() {
        return {
          samples: new Float32Array([0, 0.25, 0.5, 0]),
          frames: [{ t: {} }],
        };
      },
    },
    signal(),
    (chunk) => delivered.push(chunk),
  );
  assert.equal(calls, 1);
  assert.equal(delivered.length, 1);
  assert.deepEqual(Array.from(delivered[0].pcm), [0, 0.25, 0.5, 0]);
});
test("never restart a worker after part of the score has played", async (t) => {
  stubWorker(t, (w) => {
    w.onmessage({ data: { offset: 0, pcm: new Float32Array(1) } });
    fail(w);
  });
  let updates = 0;
  await assert.rejects(
    runVoice(input, {}, signal(), () => updates++),
    /중단/,
  );
  assert.equal(updates, 1);
});
test("a score error is propagated without restarting", async (t) => {
  stubWorker(t, (w) => w.onmessage({ data: { error: "invalid lyrics" } }));
  await assert.rejects(
    runVoice(input, {}, signal(), () => {}),
    /invalid lyrics/,
  );
});
test("stop during startup does not start a fallback", async (t) => {
  stubWorker(t, () => {});
  const ctl = new AbortController();
  const pending = runVoice(input, {}, ctl.signal, () => {});
  ctl.abort();
  await assert.rejects(pending, { name: "AbortError" });
});
test("a clip accepts the first block covering its end, even from an older worker", async (t) => {
  stubWorker(t, (w) =>
    w.onmessage({ data: { offset: 0, pcm: new Float32Array(3), frames: [] } }),
  );
  const blocks = [];
  await runVoice({ ...input, until: 2 }, {}, signal(), (block) =>
    blocks.push(block),
  );
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].pcm.length, 3);
});
