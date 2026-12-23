import FFT from "fft.js";
import { validate } from "./score.js";
import { mod, tonic } from "./music.js";

export const rate = 12000;
const hop = 120,
  nfft = 2048,
  span = 840;
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const percentile = (values, q) =>
  values.slice().sort((a, b) => a - b)[Math.floor(values.length * q)] || 0;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
export function syllables(input) {
  const raw = input
    .normalize("NFC")
    .replace(/(?!-)[\p{P}\s]+/gu, " ")
    .trim();
  if (!raw || raw.startsWith("-") || /[^가-힣 -]/.test(raw))
    throw Error("가사를 한글로 적어 주세요. 숫자와 영문은 한글로 풀어 주세요.");
  const parts = raw.match(/[가-힣-] ?/gu);
  if (parts.length > 320)
    throw Error("가사가 너무 깁니다. 320음절 이내로 나눠 주세요.");
  return parts;
}

// One estimate per 10ms. Score each possible fundamental by its partials,
// then follow a continuous melodic line rather than the loudest FFT bin.
export function track(samples, mode = "mix", progress = () => {}) {
  if (!samples.length || samples.length > rate * 180)
    throw Error("분석할 구간은 180초 이내로 선택해 주세요.");
  const fft = new FFT(nfft),
    buf = new Float32Array(nfft),
    out = new Float32Array(2 * nfft);
  const window = Float32Array.from(
    { length: span },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / span),
  );
  const frames = Math.ceil(samples.length / hop);
  const first = mode === "mix" ? 42 : 36,
    count = 89 - first;
  const scores = new Float32Array(count * frames),
    levels = new Float32Array(frames);
  const power = new Float32Array(nfft / 2),
    color = new Float32Array(frames * 16);
  const partials = Array.from({ length: count }, (_, i) =>
    Array.from({ length: 9 }, (_, j) => {
      const h = j + 1,
        freq = hz(i + first) * h;
      return {
        bin: (freq * nfft) / rate,
        weight:
          (mode === "mix" ? clamp((freq / 300) ** 1.75, 0.15, 1) : 1) /
          (1 + 0.28 * j),
      };
    }).filter((p) => p.bin < nfft / 2 - 2),
  );
  for (let f = 0; f < frames; f++) {
    if (f % 150 === 0) progress(Math.round((f * 80) / frames));
    const start = f * hop - span / 2;
    for (let i = 0; i < span; i++)
      buf[i] = (samples[start + i] || 0) * window[i];
    fft.realTransform(out, buf);
    let total = 0;
    for (let k = 1; k < power.length; k++) {
      const energy = out[k * 2] ** 2 + out[k * 2 + 1] ** 2;
      power[k] = Math.sqrt(energy);
      total += energy;
      color[f * 16 + Math.min(15, Math.floor(k / 32))] += energy;
    }
    let best = 0;
    for (let i = 0; i < count; i++) {
      let v = 0,
        base = 0;
      for (const { bin, weight } of partials[i]) {
        const k = Math.floor(bin),
          a = power[k] + (bin - k) * (power[k + 1] - power[k]);
        if (bin === partials[i][0].bin) base = a * weight;
        v += a * weight;
      }
      v = 0.86 * v + 0.14 * base;
      scores[f * count + i] = v;
      best = Math.max(best, v);
    }
    // Flat noise and unpitched percussion have little concentrated energy.
    levels[f] = best * Math.min(1, (5 * best) / Math.sqrt(total + 1e-12));
  }
  const peak = percentile(levels, 0.94) || Math.max(...levels);
  if (peak < 0.001)
    throw Error("소리가 너무 작아요. 노래가 들리는 구간을 골라 주세요.");
  const gate = mode === "mix" ? 0.175 : 0.05;
  const history = new Uint8Array(frames * (count + 1));
  let last = new Float64Array(count + 1),
    next = new Float64Array(count + 1);
  for (let f = 0; f < frames; f++) {
    const loudness = levels[f] / peak;
    const voiced = clamp((loudness - gate) * 3, -0.86, 0.82);
    const start = f * count;
    let max = 1e-8;
    for (let j = 0; j < count; j++) max = Math.max(max, scores[start + j]);
    for (let j = 0; j <= count; j++) {
      let best = -Infinity,
        from = 0;
      for (let p = 0; p <= count; p++) {
        const cost =
          j === p
            ? 0
            : j === count || p === count
              ? 1.05
              : 1.8 + Math.min(1.3, Math.abs(p - j) * 0.095);
        if (last[p] - cost > best) {
          best = last[p] - cost;
          from = p;
        }
      }
      history[f * (count + 1) + j] = from;
      next[j] =
        best +
        (j === count ? 0 : voiced - 2.55 * (1 - scores[start + j] / max));
    }
    [last, next] = [next, last];
  }
  let state = last.indexOf(Math.max(...last));
  const notes = [];
  for (let f = frames - 1; f >= 0; f--) {
    const midi = state === count ? 0 : first + state;
    if (notes.at(-1)?.midi === midi) notes.at(-1).start = f;
    else notes.push({ midi, start: f, end: f + 1 });
    state = history[f * (count + 1) + state];
  }
  const runs = [];
  for (const n of notes.reverse()) {
    if (!n.midi || n.end - n.start < 6) continue;
    const prev = runs.at(-1);
    if (prev && n.midi === prev.midi && n.start - prev.end < 5)
      prev.end = n.end;
    else runs.push(n);
  }
  if (!runs.length)
    throw Error(
      "뚜렷한 선율을 찾지 못했어요. 독창 구간이나 다른 분석 방식을 선택해 주세요.",
    );
  if (runs.length > 1500)
    throw Error(
      "음이 너무 많습니다. 보컬이 잘 들리는 짧은 구간을 선택해 주세요.",
    );
  // Changes in spectral envelope help separate repeated notes with different vowels.
  const attack = new Float32Array(frames);
  for (let i = 6; i < frames - 6; i++) {
    let dot = 0,
      a = 0,
      b = 0;
    for (let j = 0; j < 16; j++) {
      const x = Math.sqrt(color[(i - 6) * 16 + j]),
        y = Math.sqrt(color[(i + 6) * 16 + j]);
      dot += x * y;
      a += x * x;
      b += y * y;
    }
    attack[i] = clamp(1 - dot / Math.sqrt(a * b + 1e-12), 0, 1);
  }
  return { runs, levels, attack };
}

// Find the phase and tempo that put the most attacks on a quarter or eighth grid.
export function tempo(runs, manual) {
  if (manual && (!Number.isInteger(manual) || manual < 40 || manual > 220))
    throw Error("템포는 40~220 BPM으로 입력하세요.");
  const attacks = runs.filter((n) => n.end - n.start >= 10).map((n) => n.start);
  let best = -Infinity,
    result;
  const guess = manual || (!attacks.length || attacks.length < 4 ? 100 : 0);
  for (let bpm = guess || 60; bpm <= (guess || 184); bpm++) {
    let x = 0,
      y = 0,
      u = 0,
      v = 0;
    for (const t of attacks) {
      const angle = ((t * bpm) / 6000) * 2 * Math.PI;
      x += Math.cos(angle);
      y += Math.sin(angle);
      u += Math.cos(2 * angle);
      v += Math.sin(2 * angle);
    }
    const fit =
      0.52 * Math.hypot(x, y) +
      0.48 * Math.hypot(u, v) -
      0.065 * attacks.length * Math.abs(Math.log(bpm / 110));
    if (fit > best) {
      const phase = Math.atan2(v, u) / (4 * Math.PI);
      const half =
        Math.cos(phase * 2 * Math.PI) * x + Math.sin(phase * 2 * Math.PI) * y <
        0
          ? 0.5
          : 0;
      result = { bpm, phase: mod(phase + half + 0.08, 1) - 0.08 };
      best = fit;
    }
  }
  return result;
}
function estimateKey(notes) {
  const candidates = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6];
  const cost = (f) =>
    notes.reduce(
      (v, n) =>
        v +
        (!n.midi || [0, 2, 4, 5, 7, 9, 11].includes(mod(n.midi - tonic(f)))
          ? 0
          : n.beats),
      0.1 * Math.abs(f),
    );
  return candidates.sort((a, b) => cost(a) - cost(b))[0];
}
const grid = (t) => Math.round(t * 2) / 2;
function cleanRuns(runs, unit) {
  const clean = [];
  for (const [i, n] of runs.entries()) {
    const last = clean.at(-1),
      next = runs[i + 1];
    if (n.end - n.start < clamp(unit * 0.18, 8, 11)) {
      if (next && next.start - n.end < 5 && Math.abs(n.midi - next.midi) <= 2) {
        next.start = n.start;
        continue;
      }
      if (last && n.start - last.end < 5 && Math.abs(last.midi - n.midi) <= 2) {
        last.end = n.end;
        continue;
      }
    }
    if (
      last &&
      last.midi === n.midi &&
      n.start - last.start < unit * 0.3 &&
      n.start - last.end < 8
    )
      last.end = n.end;
    else clean.push({ ...n });
  }
  return clean;
}
function slotsFor(track, bpm, phase) {
  const unit = 6000 / bpm;
  const runs = cleanRuns(
    track.runs.map((n) => ({ ...n })),
    unit,
  );
  const time = (t) => t / unit - phase;
  const slots = [];
  for (const [i, n] of runs.entries()) {
    let start = Math.max(0, grid(time(n.start)));
    const prev = slots.at(-1);
    if (prev && start <= prev.start) {
      if (n.end - n.start > prev.length) {
        prev.midi = n.midi;
        prev.length = n.end - n.start;
      }
      prev.end = Math.max(prev.end, grid(time(n.end)));
      continue;
    }
    if (prev) {
      const gap = n.start - runs[i - 1].end;
      prev.end =
        gap >= unit * 0.43
          ? Math.min(
              start,
              Math.max(prev.start + 0.5, grid(time(runs[i - 1].end) + 0.11)),
            )
          : start;
    }
    slots.push({
      start,
      end: Math.max(start + 0.5, grid(time(n.end) + 0.1)),
      length: n.end - n.start,
      midi: n.midi,
      gap: i ? n.start - runs[i - 1].end : Infinity,
    });
  }
  return slots;
}
function splitPoints(track, slots, bpm, phase) {
  const { levels, attack } = track,
    unit = 6000 / bpm;
  const points = [];
  for (const s of slots) {
    for (let at = s.start + 0.5; at < s.end; at += 0.5) {
      const i = Math.round((at + phase) * unit),
        radius = clamp(Math.round(0.16 * unit), 4, 12);
      if (i < radius + 4 || i >= levels.length - radius - 4) continue;
      const before = percentile(levels.slice(i - radius - 4, i - 2), 0.74);
      const after = percentile(levels.slice(i + 2, i + radius + 4), 0.74);
      const low = percentile(levels.slice(i - radius, i + radius), 0.12);
      const dip = clamp(1 - low / (0.0001 + Math.min(before, after)), 0, 1);
      const change = Math.max(...attack.slice(i - radius, i + radius));
      const strength = dip + 0.96 * change + (Number.isInteger(at) ? 0.11 : 0);
      points.push({ at, strength, s });
    }
  }
  return points.sort((a, b) => b.strength - a.strength);
}
// Align a fixed syllable sequence globally. Breaths tend to coincide with
// word breaks; a vowel transition can split a sustained pitch, while a
// smooth interval can continue the previous vowel without another attack.
function fitWords(track, slots, words, bpm, phase) {
  const extra = words.length - slots.length;
  const allowHold =
    extra < 0 || (extra > 0 && !words.some((w) => w.trim() === "-"));
  const points = extra > 0 ? splitPoints(track, slots, bpm, phase) : [];
  const events = [];
  for (const [i, s] of slots.entries()) {
    const rest = !i || s.start > slots[i - 1].end;
    const frame = Math.round(((s.start + phase) * 6000) / bpm);
    const change = Math.max(
      0,
      ...track.attack.slice(Math.max(0, frame - 6), frame + 7),
    );
    events.push({
      s,
      at: s.start,
      rest,
      weight: Math.min(1, s.gap / 10) + change * 0.7,
    });
    for (const point of points.filter((p) => p.s === s))
      events.push({ ...point, cut: true });
  }
  if (events.length < words.length)
    throw Error(
      "가사에 비해 부르는 구간이 너무 짧습니다. 구간과 가사를 맞춰 주세요.",
    );
  events.sort((a, b) => a.at - b.at);
  let states = new Map([[0, { score: 0 }]]);
  for (const e of events) {
    const next = new Map();
    function keep(k, path) {
      if (!next.has(k) || next.get(k).score < path.score) next.set(k, path);
    }
    for (const [k, path] of states) {
      if (e.cut) keep(k, path);
      else if (allowHold && !e.rest && k > 0)
        keep(k, {
          score: path.score - e.weight - (extra >= 0 ? 1.24 : 0),
          prev: path,
          e,
          lyric: "-",
        });
      if (k === words.length) continue;
      const word = words[k],
        boundary = k > 0 && words[k - 1].endsWith(" ");
      if (e.rest && word.trim() === "-") continue;
      const len = e.s.end - e.s.start;
      let bonus = e.rest && k && !boundary ? -2 : 0;
      if (e.cut) {
        bonus += e.strength + (len <= 2 ? 0.12 : len >= 3.5 ? -0.38 : 0);
        if (boundary) bonus -= 0.23;
      }
      keep(k + 1, {
        score: path.score + bonus,
        e,
        prev: path,
        lyric: word.trim() === "-" ? "-" : word,
      });
    }
    states = next;
  }
  let chosen = states.get(words.length);
  if (!chosen)
    throw Error(
      "발성 구간과 가사 수가 맞지 않습니다. 선택한 구간의 가사만 적어 주세요.",
    );
  const result = [];
  while (chosen.prev) {
    result.push({ ...chosen.e, lyric: chosen.lyric });
    chosen = chosen.prev;
  }
  return result.reverse();
}
export function compose(track, { title, lyrics, bpm: manual, meter = "4/4" }) {
  const words = syllables(lyrics);
  const { bpm, phase } = tempo(track.runs, manual);
  const slots = slotsFor(track, bpm, phase);
  const diff = words.length - slots.length;
  if (slots.length > 320)
    throw Error("감지한 음표가 너무 많습니다. 짧은 구간을 선택해 주세요.");
  const events = fitWords(track, slots, words, bpm, phase);
  const notes = [];
  let now = 0;
  function push(midi, beats, lyric) {
    while (beats > 0) {
      notes.push({ midi, beats: Math.min(16, beats), lyric });
      beats -= 16;
      lyric = midi ? "-" : "";
    }
  }
  for (const [i, e] of events.entries()) {
    push(0, e.at - now, "");
    const end = events[i + 1]?.s === e.s ? events[i + 1].at : e.s.end;
    push(e.s.midi, end - e.at, e.lyric);
    now = end;
  }
  const result = validate({
    title,
    bpm,
    meter,
    notes,
    fifths: estimateKey(notes),
  });
  return {
    ...result,
    alignment: {
      changes: diff,
      syllables: words.filter((w) => w.trim() !== "-").length,
    },
  };
}
