import { compose, track } from "./melody.js";
self.onmessage = ({ data: { samples, options } }) => {
  try {
    const melody = track(samples, options.mode, (progress) =>
      self.postMessage({ progress }),
    );
    self.postMessage({ progress: 88 });
    self.postMessage({ score: compose(melody, options) });
  } catch (e) {
    self.postMessage({ error: e.message });
  }
};
