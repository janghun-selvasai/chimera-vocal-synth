import { splitBars, harmonize, mod } from "./music.js";

// The voice planner places the first vowel .32s into the PCM buffer.
export const lead = 0.32;
export function arrangement(score, shift, style) {
  const bars = splitBars(score),
    harmonies = harmonize(score, bars);
  const [num, den] = score.meter.split("/").map(Number);
  const step = den === 8 && num % 3 === 0 ? 1.5 : 4 / den;
  const beat = 60 / score.bpm,
    groove = style === "groove",
    events = [];
  bars.forEach((bar, i) => {
    const chord = harmonies[i],
      pc = mod(chord.root + shift);
    const bass = 36 + pc;
    const keys = chord.intervals
      .map((n) => 53 + mod(pc + n - 5))
      .sort((a, b) => a - b);
    keys.push(keys[0] + 12);
    const silent = bar.parts.every((p) => !p.midi);
    const add = (kind, note, at, length, gain) => {
      if (at >= bar.used - 0.0001) return;
      events.push({
        kind,
        note,
        t: lead + (bar.start + at) * beat,
        length: Math.min(length, bar.used - at + 0.12) * beat,
        gain: gain * (silent ? 1.15 : 1),
      });
    };
    for (let k = 0; k * step < bar.used - 0.0001; k++) {
      const pos = k * step;
      if (k % 2 === 0)
        add("bass", k === 0 ? bass : bass + 7, pos, step * 1.86, 0.25);
      if (groove) {
        if (k % 2 === 0) add("kick", 0, pos, 0.4, 0.34);
        else add("snare", 0, pos, 0.26, 0.19);
        add("hat", 0, pos, 0.13, 0.078);
        add("hat", 0, pos + step / 2, 0.12, 0.055);
      }
      if (!k || (groove && k % 2 === 1)) {
        keys
          .slice(0, 3)
          .forEach((note, j) =>
            add(
              "piano",
              note,
              pos + 0.013 * j,
              step * (k ? 0.66 : 1.55),
              k ? 0.119 : 0.137,
            ),
          );
      } else {
        add("piano", keys[[1, 2, 1, 3][k % 4]], pos, step * 1.18, 0.175);
      }
      if (!groove && (silent || k % 2 === 1))
        add("piano", keys[(k + 1) % 3], pos + step * 0.5, step * 0.68, 0.087);
    }
  });
  return events;
}
function instrument(context, kind, note) {
  const pitched = kind === "piano" || kind === "bass",
    rate = context.sampleRate;
  const sample = context.createBuffer(
    1,
    Math.round(rate * (pitched ? 3 : 0.4)),
    rate,
  );
  const data = sample.getChannelData(0);
  const omega = 2 * Math.PI * 440 * 2 ** ((note - 69) / 12);
  let seed = 71,
    prev = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate,
      a = t * omega;
    if (pitched) {
      const mid = kind === "piano";
      const attack = 1 - Math.exp(-t * 380);
      const body = 0.64 * Math.sin(a) + 0.14 * Math.sin(a * 1.0019);
      const edge =
        (0.21 * Math.sin(a * 2.001) +
          0.09 * Math.sin(a * 3.004) +
          0.044 * Math.sin(a * 4.009)) *
        Math.exp(-t * 5);
      data[i] = attack * (body + edge) * Math.exp(-t * (mid ? 2.3 : 1.44));
    } else if (kind === "kick")
      data[i] =
        Math.sin(2 * Math.PI * (52 * t + 2.7 * (1 - Math.exp(-t * 39)))) *
        Math.exp(-t * 17);
    else {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const v = seed / 2147483648 - 1;
      data[i] =
        (kind === "hat"
          ? (v - prev) * 0.48
          : v * 0.7 + 0.3 * Math.sin(1150 * t)) *
        Math.exp(-t * (kind === "hat" ? 62 : 24));
      prev = v;
    }
  }
  return sample;
}
export async function backing(score, shift, style, take) {
  const ctx = new OfflineAudioContext(1, take.samples.length, take.rate);
  const bank = new Map();
  for (const e of arrangement(score, shift, style)) {
    const key = e.kind + e.note;
    if (!bank.has(key)) bank.set(key, instrument(ctx, e.kind, e.note));
    const src = ctx.createBufferSource(),
      g = ctx.createGain();
    src.buffer = bank.get(key);
    src.connect(g).connect(ctx.destination);
    g.gain.setValueAtTime(e.gain, e.t);
    g.gain.setTargetAtTime(0, e.t + e.length, 0.034);
    src.start(e.t);
    src.stop(e.t + e.length + 0.2);
  }
  return (await ctx.startRendering()).getChannelData(0);
}
export function mix(take, bed, volume) {
  if (!bed || !volume) return take.samples;
  const out = new Float32Array(take.samples.length);
  const amount = volume / 100;
  let peak = 1;
  for (let i = 0; i < out.length; i++) {
    const value =
      take.samples[i] +
      bed[i] * amount * Math.min(1, (out.length - 1 - i) / 2400);
    peak = Math.max(peak, Math.abs(value) / 0.98);
    out[i] = value;
  }
  if (peak > 1) for (let i = 0; i < out.length; i++) out[i] /= peak;
  return out;
}
