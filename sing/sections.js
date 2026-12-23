import { isVocal } from "./score.js";
// Keep within the WASM engine's gesture capacity. Prefer a breath between
// phrases; keep melismas with their syllables. Round only absolute positions.
export function* sections(score, length) {
  const { notes, bpm } = score;
  let from = 0,
    start = 0,
    beats = 0;
  while (from < notes.length) {
    let to = notes.length;
    if (to - from > 180) {
      let breath = 0,
        onset = 0;
      for (let i = from; i < from + 180; i++) {
        if (isVocal(notes[i]) && notes[i].lyric !== "-") {
          if (onset && !isVocal(notes[i - 1])) breath = i;
          onset = i + 1;
        }
      }
      const cut = breath > from + 80 ? breath : onset - 1;
      if (cut > from && notes.slice(from, cut).some(isVocal)) to = cut;
      else {
        // Long instrumental passages consume no gesture slots. Cut at
        // the second attack so both sides contain a singable syllable.
        const first = notes.findIndex((n, i) => i >= from && isVocal(n));
        const next = notes.findIndex(
          (n, i) => i > first && isVocal(n) && n.lyric !== "-",
        );
        if (next > from) to = next;
      }
    }
    const part = notes.slice(from, to);
    for (const n of part) beats += n.beats;
    const end =
      to === notes.length
        ? length
        : Math.round((0.32 + (beats * 60) / bpm) * 48000);
    yield { notes: part, start, end };
    from = to;
    start = end;
  }
}
