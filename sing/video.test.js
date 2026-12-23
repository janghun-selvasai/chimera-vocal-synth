import test from "node:test";
import assert from "node:assert/strict";
import { framePlan } from "./video.js";
import { openRecorder } from "./record.js";

test("offline export needs no playback, screen capture or animation clock", (t) => {
  const old = globalThis.window;
  t.after(() => {
    if (old === undefined) delete globalThis.window;
    else globalThis.window = old;
  });
  globalThis.window = { VideoEncoder: class {}, AudioEncoder: class {} };
  assert.deepEqual(openRecorder(), { offline: true });
  const frames = Array.from(framePlan(909194, 48000));
  assert.equal(frames.length, 455);
  assert.equal(frames[0].time, 0);
  assert.deepEqual(
    frames.filter((f) => f.audioStart !== null).map((f) => f.audioStart),
    Array.from({ length: 19 }, (_, i) => 48000 * i),
  );
  assert.ok(
    Math.abs(frames.at(-1).time + frames.at(-1).duration - 909194 / 48000) <
      1e-8,
  );
});
test("no extra silent block on exact second boundaries", () => {
  const frames = Array.from(framePlan(96000, 48000));
  assert.equal(frames.length, 48);
  assert.equal(frames.filter((f) => f.audioStart !== null).length, 2);
  assert.equal(frames.at(-1).duration, 1 / 24);
});
