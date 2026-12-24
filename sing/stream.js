// All cursors are absolute PCM sample indices. Use the audio clock, never a
// JS timer, to place adjacent buffers and advance the mouth and score.
export class StreamPlayer {
  paused = true;
  nodes = new Set();
  start = 0;
  end = 0;
  ready = 0;
  origin = null;
  rate = 48000;
  limit = Infinity;
  get currentTime() {
    if (this.origin === null) return this.start / this.rate;
    return Math.max(
      this.start / this.rate,
      Math.min(this.end / this.rate, this.ctx.currentTime - this.origin),
    );
  }
  set currentTime(t) {
    this.cancel();
    this.start = this.end = Math.round(t * this.rate);
    this.schedule();
  }
  get waiting() {
    return (
      this.origin === null ||
      (this.end < Math.min(this.limit, this.samples.length) &&
        this.ctx.currentTime >= this.origin + this.end / this.rate)
    );
  }
  cancel() {
    for (const src of this.nodes) {
      src.onended = null;
      src.stop();
      src.disconnect();
    }
    this.nodes.clear();
    this.origin = null;
  }
  pause() {
    this.paused = true;
    this.currentTime = this.currentTime;
  }
  reset() {
    this.paused = true;
    this.currentTime = 0;
    this.samples = null;
    this.ready = 0;
  }
  play(limit = Infinity) {
    this.limit = limit;
    this.ctx ??= new AudioContext({ sampleRate: this.rate });
    this.paused = false;
    if (this.samples && this.start >= this.samples.length) this.currentTime = 0;
    this.schedule();
    return this.ctx.resume();
  }
  push(samples, ready) {
    this.samples = samples;
    this.ready = ready;
    this.schedule();
  }
  schedule() {
    if (this.paused || !this.samples) return;
    const { ctx, rate, samples } = this;
    const length = Math.min(samples.length, this.limit);
    const ready = Math.min(this.ready, length);
    const step = rate / 4;
    const done = ready === length;
    if (done && this.start >= ready) {
      this.onended();
      return;
    }
    if (this.end >= ready) return;
    if (this.waiting) {
      if (!done && ready - this.end < rate * 0.8) return;
      this.start = this.end;
      this.origin = ctx.currentTime + 0.045 - this.start / rate;
    }
    while (
      this.end < ready &&
      (done || ready - this.end >= step) &&
      this.nodes.size < 12
    ) {
      const next = Math.min(ready, this.end + step);
      const src = ctx.createBufferSource();
      src.buffer = ctx.createBuffer(1, next - this.end, rate);
      src.buffer.copyToChannel(samples.subarray(this.end, next), 0);
      src.connect(ctx.destination);
      this.nodes.add(src);
      src.onended = () => {
        if (!this.nodes.delete(src)) return;
        src.disconnect();
        if (next === length) this.onended();
        else this.schedule();
      };
      src.start(this.origin + this.end / rate);
      this.end = next;
    }
  }
}
