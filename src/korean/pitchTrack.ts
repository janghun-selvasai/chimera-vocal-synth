/** Estimate output F0 from PCM. A missing or ambiguous period leaves a gap.
 * Average six samples at a time for an 8 kHz analysis buffer. Each frame is
 * centred on the same 10 ms clock as the geometry, with 40 ms of support. */
export function pitchTrack(pcm: Float32Array) {
  const audio = new Float32Array(Math.floor(pcm.length / 6));
  for (let i = 0; i < audio.length; i++) {
    let sum = 0;
    for (let n = 0; n < 6; n++) sum += pcm[6 * i + n];
    audio[i] = sum / 6;
  }
  const result = new Float32Array(Math.ceil(audio.length / 80));
  const corr = new Float64Array(119);
  for (let center = 160; center + 160 <= audio.length; center += 80) {
    const start = center - 160;
    let power = 0;
    for (let j = start; j < start + 320; j++) power += audio[j] ** 2;
    if (power < 320 * 0.002 ** 2) continue;
    let best = 0;
    for (let lag = 14; lag < corr.length; lag++) {
      let left = 0,
        right = 0,
        product = 0;
      for (let j = start; j < start + 320 - lag; j++) {
        const a = audio[j],
          b = audio[j + lag];
        left += a * a;
        right += b * b;
        product += a * b;
      }
      corr[lag] = product / Math.sqrt(left * right + 1e-20);
      best = Math.max(best, corr[lag]);
    }
    const threshold = Math.max(0.68, best * 0.92);
    for (let k = 15; k < corr.length - 1; k++) {
      const a = corr[k - 1],
        b = corr[k],
        c = corr[k + 1];
      if (b < threshold || b <= a || b < c) continue;
      const lag = k + (0.5 * (a - c)) / (a - 2 * b + c);
      result[center / 80] = 8000 / lag;
      break;
    }
  }
  // Reject isolated single-frame detections, including isolated octave slips.
  const stable = result.slice();
  for (let i = 1; i < result.length - 1; i++) {
    const f = result[i];
    if ([result[i - 1], result[i + 1]].every((v) => Math.abs(v - f) > f * 0.2))
      stable[i] = 0;
  }
  return stable;
}
