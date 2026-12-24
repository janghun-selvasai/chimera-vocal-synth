// planSong takes the next onset and the current coda out of the
// preceding vowel. Give them a shared budget on crowded beats. The
// planner scales VOT with closure and handles held syllables itself.
export function singable(syl, held) {
  return held
    ? { ...syl, onset: [], coda: [], melisma: true }
    : { ...syl, onsetShare: Math.min(syl.onsetShare || 1, 0.42) };
}

// Shape only adjacent vowels within one breath. A short glide between
// distinct pitches must leave a steady centre on both sides of the beat.
export function connect(part) {
  const mouths = new Map(),
    pitches = new Map();
  for (const g of part.gestures) {
    if (g.targets.lipAp !== undefined && g.targets.jaw !== undefined)
      mouths.set(g.t0, g);
    if (g.label === "pitch") pitches.set(g.t0, g);
  }
  let previous;
  for (const s of part.segments) {
    if (previous?.kind === "vowel" && s.kind === "vowel") {
      const room = Math.min(previous.t1 - previous.t0, s.t1 - s.t0);
      for (const map of [mouths, pitches]) {
        const a = map.get(previous.t0),
          b = map.get(s.t0);
        if (!a || !b) continue;
        const width = Math.min(room * 0.41, map === mouths ? 0.075 : 0.088);
        a.rampOut = b.rampIn = width;
      }
    }
    previous = s;
  }
}

// A breath loses voicing abruptly below the oscillation threshold.
// Ease the level before that happens, retaining the nasal/lateral closure.
// Calculate on the voice clock so chunk sizes and the backing cannot
// change the release. Never gate the start of the next consonant.
export function releases(segments, rate) {
  const fades = [];
  let vowel;
  for (const [i, s] of segments.entries()) {
    if (s.kind === "vowel") vowel = s;
    const gap = (segments[i + 1]?.t0 ?? Infinity) - s.t1;
    if (gap < 0.06) continue;
    if (vowel && ["vowel", "nasal", "lateral"].includes(s.kind)) {
      const coda = s !== vowel;
      const span = Math.min(coda ? 0.19 : 0.34, (s.t1 - vowel.t0) * 0.67);
      const end = s.t1 + Math.min(0.06, gap * 0.5);
      fades.push({
        from: Math.round((s.t1 - span) * rate),
        to: Math.round(end * rate),
        floor: coda ? 0.4 : 0.25,
        until: Math.round((s.t1 + Math.min(0.14, gap)) * rate),
      });
    }
    vowel = null;
  }
  // Short, damped early reflections, no feedback. The last tap fits
  // inside the existing 160 ms tail and cannot sustain a new vowel.
  const delays = [0.019, 0.031, 0.047, 0.071, 0.097, 0.137].map((t) =>
    Math.round(t * rate),
  );
  const len = delays.at(-1) + 1,
    room = new Float32Array(len);
  let done = 0,
    index = 0,
    filtered = 0;
  return (samples, until) => {
    for (; index < fades.length; index++) {
      const f = fades[index];
      if (f.from >= until) break;
      for (let i = Math.max(f.from, done); i < Math.min(until, f.until); i++) {
        const u =
          i < f.to
            ? (i - f.from) / (f.to - f.from)
            : (f.until - i) / (f.until - f.to);
        samples[i] *= 1 - (1 - f.floor) * u * u * (3 - 2 * u);
      }
      if (f.until > until) break;
    }
    for (let i = done; i < until; i++) {
      filtered += 0.34 * (samples[i] - filtered);
      room[i % len] = filtered;
      samples[i] +=
        0.094 * room[(i + len - delays[0]) % len] -
        0.079 * room[(i + len - delays[1]) % len] +
        0.065 * room[(i + len - delays[2]) % len] +
        0.049 * room[(i + len - delays[3]) % len] -
        0.041 * room[(i + len - delays[4]) % len] +
        0.024 * room[(i + len - delays[5]) % len];
    }
    done = until;
  };
}
