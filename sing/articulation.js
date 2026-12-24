// All time constants here are seconds. The score's clock is immutable.
// A 16th at 75 bpm has the same budget as an 8th at 150 bpm.
function density(seconds) {
  const x = Math.max(0, Math.min(1, (0.2 - seconds) / 0.11));
  return x * x * (3 - 2 * x);
}

// planSong borrows time from the preceding note for the upcoming onset.
// Allow more time for the nucleus before a simple closure than before
// a cluster. Never shorten a sustained vowel just because it changes pitch.
export function prepareArticulation(notes, bpm) {
  const weights = notes.map((n, i) =>
    notes[i + 1]?.syl.melisma || n.syl.melisma
      ? 0
      : density((n.beats * 60) / bpm),
  );
  for (const [i, n] of notes.entries()) {
    const prev = notes[i - 1],
      syl = n.syl;
    const left = weights[i - 1] || 0,
      right = weights[i];
    if (left && syl.onset.length === 1 && !prev.syl.coda.length) {
      const tap = syl.onset[0].ipa === "ɾ";
      if (!tap)
        syl.onsetShare = Math.min(syl.onsetShare ?? 0.42, 0.42 - 0.052 * left);
    }
    // A voiceless onset has to let the folds close before the vowel
    // becomes audible. Spend a little of the previous longer note (or
    // the phrase preroll), never time from a short neighbour.
    const attack = syl.onset[0];
    if (
      right &&
      !prev?.syl.melisma &&
      (attack?.aspirated || attack?.vot || ["s", "ɕ"].includes(attack?.ipa))
    ) {
      const lag = attack.aspirated ? 0.025 : 0.011;
      syl.voiceLag = right * (1 - left) * lag;
    }
    // The first sibilant has no preceding note to bound it. Its isolated
    // speech duration can be longer than the entire first sung syllable.
    if (i === 0 && right && attack?.dur && ["s", "ɕ"].includes(attack.ipa)) {
      const [c, ...tail] = syl.onset;
      syl.onset = [{ ...c, dur: c.dur * (1 - 0.42 * right) }, ...tail];
    }
  }
  return weights;
}

// Speed up the physical movements only where the neighbouring vowels
// compete for the same time. Keep gesture targets and the pitch plan.
export function fitArticulation(part, weights, notes) {
  if (!weights.some(Boolean)) return;
  const vowels = part.segments.filter((s) => s.kind === "vowel");
  if (vowels.length !== weights.length) return;
  const breath = part.gestures.find((g) => g.label === "breath");
  if (
    breath &&
    ["stop", "fricative", "affricate"].includes(part.segments[0].kind)
  )
    breath.rampIn *= 1 - 0.68 * weights[0];
  for (const g of part.gestures) {
    if (
      g.label === "pitch" ||
      g.label === "exhale" ||
      g.label === "breath" ||
      g.label === "vibrato"
    )
      continue;
    const t = (g.t0 + g.t1) * 0.5;
    const i = vowels.findLastIndex((v) => v.t0 <= t);
    const v = vowels[i];
    const self = v && v.ipa === g.label && Math.abs(v.t0 - g.t0) < 0.0001;
    const w = i < 0 ? weights[0] : weights[i],
      next = weights[i + 1] || 0,
      prev = weights[i - 1] || 0;
    if (self) {
      const load = Math.max(w, 0.45 * prev);
      if (!load) continue;
      g.speed = 1 + 0.85 * load;
      g.rampIn *= 1 - 0.32 * prev;
      g.rampOut *= 1 - 0.4 * w;
    } else if (g.targets.abduction !== undefined) {
      if (!w && !next) continue;
      g.rampIn *= 1 - 0.55 * w;
      if (g.label === "voiceless")
        g.t0 += Math.min(0.012, (g.t1 - g.t0) * 0.4) * w;
      g.rampOut *= 1 - 0.62 * Math.max(next, 0.4 * w);
    } else if (w && g.releaseHold !== undefined) {
      // The default contact lead and 45 ms release hold are calibrated
      // for speech. Leaving them fixed can cover the next short vowel.
      g.rampIn *= 1 - 0.42 * w;
      g.rampOut *= 1 - 0.33 * w;
      g.speed = (g.speed || 1) * (1 + 0.26 * w);
      g.releaseHold *= 1 - 0.55 * w;
      g.t0 += Math.min((g.t1 - g.t0) * 0.3, 0.012) * w;
    } else if (
      w &&
      (g.targets.tbX !== undefined ||
        g.targets.velum !== undefined ||
        g.targets.jaw !== undefined)
    ) {
      g.rampIn *= 1 - 0.45 * w;
      g.rampOut *= 1 - 0.45 * w;
    }
  }

  // Drive short runs with small pressure changes across words. Allow
  // for lung response before a vowel. Keep within the sung breath.
  if (!breath) return;
  for (const [i, v] of vowels.entries()) {
    const w = weights[i];
    if (!w) continue;
    const attack = i === 0 || notes[i - 1].syl.wordEnd;
    const tail = notes[i].syl.wordEnd;
    if (!attack && !tail) continue;
    const start = Math.max(breath.t0 + 0.012, v.t0 - 0.035);
    const end = Math.min(v.t1 - 0.015, breath.t1 - 0.03);
    if (end <= start) continue;
    part.gestures.push({
      label: "diction",
      t0: start,
      t1: end,
      rampIn: Math.min(0.025, start - breath.t0),
      rampOut: 0.03,
      strength: 2,
      targets: { breath: 1 + (attack ? 0.12 : -0.095) * w },
    });
  }
}
