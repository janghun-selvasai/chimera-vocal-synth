import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  Mp4OutputFormat,
  WebMOutputFormat,
  Output,
  canEncodeAudio,
  canEncodeVideo,
} from "mediabunny";

const fps = 24,
  videoRate = 3200000,
  audioRate = 160000;
export async function chooseFormat(canvas, rate) {
  for (const [ext, video, audio] of [
    ["mp4", "avc", "aac"],
    ["webm", "vp9", "opus"],
    ["webm", "vp8", "opus"],
  ]) {
    if (
      (await canEncodeAudio(audio, {
        numberOfChannels: 1,
        sampleRate: rate,
        bitrate: audioRate,
      })) &&
      (await canEncodeVideo(video, {
        width: canvas.width,
        height: canvas.height,
        bitrate: videoRate,
      }))
    )
      return { ext, video, audio };
  }
  return null;
}

// Keep the partial last frame and audio block on the same sample clock.
export function* framePlan(length, rate) {
  for (let i = 0; i * rate < length * fps; i++) {
    const start = (i * rate) / fps;
    yield {
      time: start / rate,
      duration: Math.min(rate / fps, length - start) / rate,
      audioStart: i % fps === 0 ? start : null,
      percent: Math.floor((100 * start) / length),
    };
  }
}

// Each timestamp comes from the PCM clock. Do not wait for animation frames,
// playback events or timers: a hidden tab may not receive any of those.
export async function exportVideo(
  format,
  canvas,
  draw,
  samples,
  rate,
  signal,
  progress,
) {
  const target = new BufferTarget();
  const mp4 = format.ext === "mp4";
  const output = new Output({
    format: mp4
      ? new Mp4OutputFormat({ fastStart: "in-memory" })
      : new WebMOutputFormat(),
    target,
  });
  const video = new CanvasSource(canvas, {
    codec: format.video,
    bitrate: videoRate,
    keyFrameInterval: 2,
  });
  const audio = new AudioBufferSource({
    codec: format.audio,
    bitrate: audioRate,
  });
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  let percent = -1;
  try {
    signal.throwIfAborted();
    await output.start();
    for (const f of framePlan(samples.length, rate)) {
      signal.throwIfAborted();
      // Interleave at most one second of audio ahead. This bounds encoder
      // queues and does not duplicate a full song's PCM in an AudioBuffer.
      if (f.audioStart !== null) {
        const data = samples.subarray(f.audioStart, f.audioStart + rate);
        const buffer = new AudioBuffer({
          numberOfChannels: 1,
          length: data.length,
          sampleRate: rate,
        });
        buffer.copyToChannel(data, 0);
        await audio.add(buffer);
      }
      draw(f.time);
      await video.add(f.time, f.duration);
      if (f.percent !== percent) {
        percent = f.percent;
        progress(percent);
      }
    }
    signal.throwIfAborted();
    await output.finalize();
    signal.throwIfAborted();
    return {
      blob: new Blob([target.buffer], {
        type: mp4 ? "video/mp4" : "video/webm",
      }),
      ext: format.ext,
    };
  } finally {
    if (output.state === "started") await output.cancel();
  }
}
