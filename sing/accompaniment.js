import { isVocal } from "./score.js";
import { splitBars, harmonize, mod, chord } from "./music.js";

// The voice planner places the first vowel .32s into the PCM buffer.
export const lead = 0.32;
export function arrangement(score, shift, style) {
  if (style === "off") return [];
  const bars = splitBars(score);
  const [num, den] = score.meter.split("/").map(Number);
  const step = den === 8 && num % 3 === 0 ? 1.5 : 4 / den;
  const beat = 60 / score.bpm,
    groove = style === "groove",
    events = [];
  // Play the printed instrumental line once per original note, even across barlines.
  let at = 0;
  for (const n of score.notes) {
    if (n.midi && !isVocal(n)) {
      for (const tone of n.underlay || []) {
        if (tone.offset < n.beats)
          events.push({
            kind: "piano",
            note: tone.midi + shift,
            t: lead + (at + tone.offset) * beat,
            length: Math.min(tone.beats, n.beats - tone.offset) * beat,
            gain: 0.26,
          });
      }
      events.push({
        kind: "piano",
        note: n.midi + shift,
        t: lead + at * beat,
        length: n.beats * beat,
        gain: 0.34,
      });
    }
    at += n.beats;
  }
  if (style === "printed") return events;
  if (style === "chords") {
    // Realise only the symbols in the source, on their printed attacks.
    // No inferred harmony in unsigned bars or extra hits during rests.
    for (const bar of bars) {
      const marks = [
        { offset: 0, name: score.chords?.[bar.index] },
        ...(score.changes?.[bar.index] || []),
      ].filter((m) => m.offset < bar.used);
      for (const [i, m] of marks.entries()) {
        const harmony = chord(m.name);
        if (!harmony) continue;
        const pc = mod(harmony.root + shift);
        const duration = (marks[i + 1]?.offset ?? bar.used) - m.offset;
        if (duration <= 0) continue;
        for (const interval of harmony.intervals) {
          events.push({
            kind: "sustain",
            note: interval === 0 ? 36 + pc : 48 + mod(pc + interval),
            t: lead + (bar.start + m.offset) * beat,
            length: duration * beat,
            gain:
              (interval === 0 ? 0.147 : 0.106) *
              Math.sqrt(3 / harmony.intervals.length),
          });
        }
      }
    }
    return events;
  }
  const harmonies = harmonize(score, bars);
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
function instrument(rate, kind, note) {
  const held = kind === "sustain";
  const pitched = held || kind === "piano" || kind === "bass";
  const data = new Float32Array(
    Math.round(rate * (held ? 8 : pitched ? 3 : 0.4)),
  );
  const omega = 2 * Math.PI * 440 * 2 ** ((note - 69) / 12);
  let seed = 71,
    prev = 0;
  for (let i = 0; i < data.length; i++) {
    const t = i / rate,
      a = t * omega;
    if (pitched) {
      const mid = kind === "piano";
      const attack = 1 - Math.exp(-t * (held ? 75 : 380));
      const body = 0.64 * Math.sin(a) + 0.14 * Math.sin(a * 1.0019);
      const edge =
        (0.21 * Math.sin(a * 2.001) +
          0.09 * Math.sin(a * 3.004) +
          0.044 * Math.sin(a * 4.009)) *
        Math.exp(-t * 5);
      data[i] =
        attack *
        (body + edge) *
        Math.exp(-t * (held ? 0.74 : mid ? 2.3 : 1.44));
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
  return data;
}
// Mix each instrument into PCM once when its onset reaches the render
// cursor. Its release carries into future blocks without a second clock.
export function backing(score, shift, style, take) {
  const rate = take.rate;
  const events = arrangement(score, shift, style).sort((a, b) => a.t - b.t);
  const bank = new Map();
  const samples = new Float32Array(take.samples.length);
  const decay = Math.exp(-1 / (rate * 0.034));
  let next = 0;
  return (until) => {
    while (next < events.length && Math.round(events[next].t * rate) < until) {
      const e = events[next++];
      const start = Math.round(e.t * rate),
        release = Math.round(e.length * rate);
      const key = e.kind + e.note;
      if (!bank.has(key)) bank.set(key, instrument(rate, e.kind, e.note));
      const data = bank.get(key);
      const count = Math.min(
        data.length,
        samples.length - start,
        release + Math.round(0.2 * rate),
      );
      let gain = e.gain;
      for (let i = 0; i < count; i++) {
        samples[start + i] += data[i] * gain;
        if (i >= release) gain *= decay;
      }
    }
    return samples;
  };
}
// A memoryless soft knee keeps the first streamed block identical to export,
// even when a louder peak arrives much later in the song.
export function mix(
  take,
  bed,
  volume,
  out = null,
  from = 0,
  to = take.samples.length,
) {
  if (!bed || !volume) return take.samples;
  out ??= new Float32Array(take.samples.length);
  const amount = volume / 100;
  for (let i = from; i < to; i++) {
    const value =
      take.samples[i] +
      bed[i] * amount * Math.min(1, (out.length - 1 - i) / 2400);
    const peak = Math.abs(value);
    out[i] =
      peak <= 0.9
        ? value
        : Math.sign(value) * (0.9 + 0.08 * Math.tanh((peak - 0.9) / 0.08));
  }
  return out;
}
