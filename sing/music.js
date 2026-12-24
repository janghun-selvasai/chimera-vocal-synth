const names = ["C", "D", "E", "F", "G", "A", "B"],
  naturals = [0, 2, 4, 5, 7, 9, 11];
export const mod = (n, d = 12) => ((n % d) + d) % d;
export const tonic = (f) => mod(f * 7);
export const keys = [
  "C♭",
  "G♭",
  "D♭",
  "A♭",
  "E♭",
  "B♭",
  "F",
  "C",
  "G",
  "D",
  "A",
  "E",
  "B",
  "F♯",
  "C♯",
];
export const signature = (f) =>
  Array.from({ length: Math.abs(f) }, (_, i) =>
    mod(f > 0 ? 3 + i * 4 : 6 - i * 4, 7),
  );
export function spelling(midi, f = 0) {
  const scale = signature(f);
  let best;
  for (let d = 0; d < 7; d++) {
    const oct = Math.round((midi - naturals[d]) / 12);
    const alt = midi - 12 * oct - naturals[d];
    const key = scale.includes(d) ? Math.sign(f) : 0;
    const cost =
      Math.abs(alt - key) * 4 + Math.abs(alt) + (alt * (f || 1) < 0 ? 0.5 : 0);
    if (!best || cost < best.cost)
      best = {
        cost,
        alt,
        key,
        step: (oct - 5) * 7 + d,
        name: names[d] + ["𝄫", "♭", "", "♯", "𝄪"][alt + 2] + (oct - 1),
      };
  }
  return best;
}
export const widthOf = (meter) => {
  const [n, d] = meter.split("/").map(Number);
  return (4 * n) / d;
};
export function splitBars(score) {
  const size = widthOf(score.meter);
  let at = 0,
    bars = [];
  for (const [i, n] of score.notes.entries()) {
    let left = n.beats;
    while (left > 1e-7) {
      let b = bars.at(-1);
      if (!b || b.used >= b.size - 1e-7) {
        b = {
          start: at,
          used: 0,
          size:
            !bars.length && score.pickup > 0 && score.pickup < size
              ? score.pickup
              : size,
          index: bars.length,
          parts: [],
        };
        bars.push(b);
      }
      const beats = Math.min(b.size - b.used, left);
      b.parts.push({
        i,
        midi: n.midi,
        offset: b.used,
        beats,
        at,
        from: left < n.beats - 1e-7,
        to: left > beats + 1e-7,
        lyric: left < n.beats - 1e-7 ? "" : n.lyric,
      });
      b.used += beats;
      at += beats;
      left -= beats;
    }
  }
  return bars;
}
const triads = {
  "": [0, 4, 7],
  maj: [0, 4, 7],
  m: [0, 3, 7],
  min: [0, 3, 7],
  6: [0, 4, 7, 9],
  7: [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  sus4: [0, 5, 7],
  dim: [0, 3, 6],
  aug: [0, 4, 8],
};
export function chord(s) {
  if (typeof s !== "string" || s.length > 20) return null;
  const match =
    /^([A-G])([b#]?)(maj7|m7|maj|min|6|7|m|sus4|dim|aug)?(?:\/[A-G][b#]?)?$/.exec(
      s.replaceAll("♭", "b").replaceAll("♯", "#"),
    );
  if (!match) return null;
  const [, letter, alt, suffix = ""] = match;
  const root = mod(
    naturals[names.indexOf(letter)] + (alt === "#" ? 1 : alt === "b" ? -1 : 0),
  );
  return {
    root,
    intervals: triads[suffix],
    name: match[0].replaceAll("b", "♭").replaceAll("#", "♯"),
  };
}
export function harmonize(score, bars = splitBars(score)) {
  let previous, printed;
  return bars.map((b, i) => {
    printed = chord(score.chords?.[i]) ?? printed;
    let value = printed;
    if (!value) {
      const sung = b.parts.filter((n) => n.midi);
      if (!sung.length && previous) value = previous;
      else {
        const f = score.fifths || 0;
        let max = -Infinity;
        for (const [degree, minor] of [
          [0, false],
          [7, false],
          [5, false],
          [9, true],
          [2, true],
          [4, true],
        ]) {
          const root = mod(tonic(f) + degree);
          const intervals = triads[minor ? "m" : ""];
          let fit = degree === 0 ? (i === bars.length - 1 ? 1 : 0.25) : 0;
          for (const n of sung) {
            const distance = mod(n.midi - root);
            fit +=
              n.beats *
              (intervals.includes(distance) ? 1 : 0) *
              (n.offset === 0 ? 1.3 : 1);
          }
          if (fit > max) {
            max = fit;
            value = {
              root,
              intervals,
              name:
                spelling(60 + root, f).name.slice(0, -1) + (minor ? "m" : ""),
            };
          }
        }
      }
    }
    previous = value;
    return value;
  });
}
