import { isVocal } from "./score.js";

// Dynamics are computed on the whole score, before the renderer splits
// it into engine-sized sections. A tie adds time, not a fresh accent.
export function expressionScore(score) {
  const notes = score.notes.map((n) => ({ ...n }));
  const beat = 60 / score.bpm;
  let phrase = [],
    time = 0,
    gap = 0;
  function flush() {
    if (phrase.length > 1) shape(phrase);
    phrase = [];
  }
  for (const n of notes) {
    const d = n.beats * beat;
    const prev = phrase.at(-1);
    if (!isVocal(n)) gap += d;
    else if (n.lyric === "-" && prev && !gap) {
      prev.duration += d;
      prev.notes.push(n);
    } else {
      if (
        prev &&
        (gap >= Math.min(1.2, Math.max(0.6, 0.95 * beat)) ||
          (gap > 0 && /[요죠다]$/.test(prev.text)))
      )
        flush();
      phrase.push({
        notes: [n],
        text: n.lyric.trim(),
        space: n.lyric.endsWith(" "),
        time,
        duration: d,
        afterRest: gap > 0,
      });
      gap = 0;
    }
    time += d;
  }
  flush();
  return { ...score, notes };
}

// Explicit word boundaries win. Unspaced staff lyrics have no reliable
// word breaks: use weak cues from particles/endings only for prominence.
// They must never alter Korean liaison or the lyric text.
function shape(syllables) {
  const spaced = syllables.some((s, i) => s.space && i < syllables.length - 1);
  const last = syllables.at(-1);
  const duration = last.time + last.duration - syllables[0].time;
  const high = Math.max(...syllables.map((s) => s.notes[0].midi));
  let best = -Infinity,
    focus;
  for (const [i, s] of syllables.entries()) {
    const prev = syllables[i - 1],
      next = syllables[i + 1];
    const continuation =
      !spaced &&
      !s.afterRest &&
      (prev?.weak || prev?.text !== "이") &&
      /^(에서|에게|에도|으로|까지|부터|에는|처럼|이라)$/.test(
        (prev?.text ?? "") + s.text,
      );
    s.head =
      !prev ||
      s.afterRest ||
      (!prev.bound && (prev.space || (!spaced && prev.weak && !continuation)));
    // A bound noun before 있다/없다 stays light even after a space.
    s.bound =
      !s.afterRest &&
      s.text === "수" &&
      next &&
      !next.afterRest &&
      /[있없]/.test(next.text) &&
      prev &&
      /[\uac00-\ud7a3]/.test(prev.text) &&
      (prev.text.charCodeAt(0) - 0xac00) % 28 === 8; // ㄹ
    const end = !next || s.space || next.afterRest;
    s.weak =
      s.bound ||
      continuation ||
      (!s.head && (end || !spaced) && /[은는을를이가에의도만던]/.test(s.text));
    if (end && /[요죠다]/.test(s.text)) s.weak = true;
    if (next === last && next.text === "요" && /[까나어아]/.test(s.text))
      s.weak = true;
    const p = (s.time + 0.38 * s.duration - syllables[0].time) / duration;
    s.arc = Math.sin(Math.PI * p);
    const salience =
      0.9 * s.arc +
      0.65 * Number(s.head) +
      0.5 * Math.min(1, s.duration / 0.6) +
      0.48 * Math.max(0, 1 - (high - s.notes[0].midi) / 9) -
      Number(end) * 0.32;
    if (!s.weak && !prev?.bound && salience > best) {
      focus = s;
      best = salience;
    }
  }
  for (const s of syllables) {
    // An arch across the sentence, a local lift on word attacks and a
    // single stronger focus. Back off for fast diction handled upstream.
    const weight = Math.min(1, s.duration / 0.22);
    const drive =
      weight *
      Math.max(
        -0.17,
        -0.062 +
          0.112 * s.arc +
          (s.weak ? -0.175 : s.head ? 0.092 : 0) +
          (s === focus ? 0.06 : 0) -
          (s === last ? 0.045 : 0),
      );
    for (const n of s.notes) n.drive = drive;
  }
}

// Let pressure rise a little before the vowel and overlap its neighbours.
// Stay inside the original breath, including on a short pickup.
export function shapeBreath(part, phrase, curve) {
  const vowels = part.segments.filter((s) => s.kind === "vowel");
  const breath = part.gestures.find((g) => g.label === "breath");
  if (
    !breath ||
    vowels.length !== phrase.length ||
    !phrase.some((n) => n.drive)
  )
    return;
  // Keep rests and isolated words at unity. Never interpolate across a breath.
  const point = (time, level) => curve.push({ time, gain: 10 ** (level / 20) });
  const start = vowels[0].t0;
  const previous = curve.at(-1);
  if (!previous || previous.time < start - 0.06) point(start - 0.06, 0);
  else if (previous.time >= start)
    previous.time = (curve.at(-2).time + start) / 2;
  for (let i = 0; i < phrase.length; i++) {
    const drive = phrase[i].drive;
    if (phrase[i].lyric === "-") continue;
    let j = i;
    while (phrase[j + 1]?.lyric === "-") j++;
    const v = vowels[i];
    const end = vowels[j].t1;
    const dB = drive * 14;
    const span = end - v.t0;
    const attack = v.t0 + Math.min(0.105, span * 0.36);
    point(attack, dB);
    if (span > 0.36)
      point(
        end - Math.min(0.1, span * 0.22),
        dB - (j === phrase.length - 1 ? 1.15 : 0.55),
      );
    const peak = Math.max(
      breath.t0 + 0.012,
      v.t0 + Math.min(0.055, (end - v.t0) * 0.22),
    );
    const release = Math.min(
      breath.t1,
      Math.max(peak, end - Math.min(0.24, span * 0.38)),
    );
    if (peak >= breath.t1) continue;
    part.gestures.push({
      label: "phrase",
      t0: peak,
      t1: release,
      rampIn: Math.min(0.155, peak - breath.t0),
      rampOut: Math.min(end - release + 0.09, breath.t1 - release),
      strength: 2,
      targets: { breath: 1 + 0.52 * drive },
    });
  }
  const end = vowels.at(-1).t1;
  curve.push({ time: end, gain: curve.at(-1).gain });
  point(end + 0.06, 0);
}

// Interpolate on the vocal sample clock, before room reflections and mix.
export function expressionGain(curve, rate) {
  let index = 0,
    done = 0,
    power = 0;
  const attack = 1 - Math.exp(-1 / (rate * 0.034)),
    release = 1 - Math.exp(-1 / (rate * 0.091));
  return (samples, until) => {
    if (!curve.length) return;
    for (let i = done; i < until; i++) {
      const t = i / rate;
      while (index + 1 < curve.length && t >= curve[index + 1].time) index++;
      const a = curve[index],
        b = curve[index + 1];
      if (!b || t < a.time || (a.gain === 1 && b.gain === 1)) {
        power = 0;
        continue;
      }
      const x = (t - a.time) / (b.time - a.time);
      const gain = a.gain + (b.gain - a.gain) * x * x * (3 - 2 * x);
      const v = samples[i];
      // Ease sustained loud vowels above -14 dBFS without lifting silences.
      power += (v * v - power) * (v * v > power ? attack : release);
      samples[i] = v * gain * (power > 0.04 ? (0.04 / power) ** 0.21 : 1);
    }
    done = until;
  };
}
