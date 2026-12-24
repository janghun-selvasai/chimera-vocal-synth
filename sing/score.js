import { spelling, widthOf, chord, splitBars } from "./music.js";
// A pitch without a lyric belongs to the instruments, not the vocal line.
export const isVocal = (n) => Boolean(n.midi && n.lyric);
export const seconds = (score) =>
  (score.notes.reduce((t, n) => t + n.beats, 0) * 60) / score.bpm;
export function validate(score) {
  if (
    !score ||
    !Array.isArray(score.notes) ||
    !score.notes.some((n) => n?.midi)
  )
    throw Error("멜로디를 찾지 못했어요. 음표가 선명한 악보를 선택해 주세요.");
  const multi = score.pageCount > 1;
  if (multi && (score.notes.length > 960 || seconds(score) > 360))
    throw Error(
      "이어 붙인 곡은 음표와 쉼표 960개, 6분까지 지원해요. 페이지를 줄이거나 템포를 높여 주세요.",
    );
  if (!multi && (score.notes.length > 320 || seconds(score) > 180))
    throw Error("한 번에 320개 음표와 쉼표, 180초 이내로 나눠 주세요.");
  if (!Number.isInteger(score.bpm) || score.bpm < 40 || score.bpm > 220)
    throw Error("템포는 40~220 BPM으로 설정해 주세요.");
  if (!/^([1-9]|1[0-2])\/(2|4|8|16)$/.test(score.meter))
    throw Error("박자를 확인해 주세요.");
  let held = false;
  for (const n of score.notes) {
    if (
      !Number.isInteger(n.midi) ||
      (n.midi !== 0 && (n.midi < 36 || n.midi > 88)) ||
      !Number.isFinite(n.beats) ||
      n.beats < 0.1 ||
      n.beats > 32
    )
      throw Error("음역(C2~E6) 또는 음 길이를 확인해 주세요.");
    if (
      !n.midi ||
      typeof n.lyric !== "string" ||
      !(/^[가-힣] ?$/.test(n.lyric) || (held && n.lyric === "-"))
    )
      n.lyric = "";
    held = isVocal(n);
  }
  return {
    ...(multi ? { pageCount: score.pageCount } : {}),
    title: String(score.title || "새 악보").slice(0, 70),
    bpm: score.bpm,
    meter: score.meter,
    fifths:
      Number.isInteger(score.fifths) && Math.abs(score.fifths) <= 7
        ? score.fifths
        : 0,
    chords: Array.isArray(score.chords)
      ? score.chords.map((s) => chord(s)?.name || "")
      : [],
    changes: Array.isArray(score.changes)
      ? score.changes.map((list) =>
          Array.isArray(list)
            ? list.flatMap(({ offset, name }) => {
                const symbol = chord(name);
                return symbol &&
                  Number.isFinite(offset) &&
                  offset > 0 &&
                  offset < widthOf(score.meter)
                  ? [{ offset, name: symbol.name }]
                  : [];
              })
            : [],
        )
      : [],
    pickup:
      score.pickup >= 0.1 && score.pickup < widthOf(score.meter)
        ? Number(score.pickup)
        : 0,
    warning: String(score.warning || "").slice(0, 250),
    notes: score.notes,
  };
}
export function joinPages(pages) {
  const first = pages[0];
  if (pages.length === 1) return structuredClone(first);
  const warnings = new Set();
  if (
    pages.some(
      (p) =>
        p.bpm !== first.bpm ||
        p.meter !== first.meter ||
        p.fifths !== first.fifths,
    )
  )
    warnings.add("페이지별 설정이 달라 첫 장의 빠르기·박자·조표로 표시합니다.");
  const notes = [],
    changes = new Map();
  let beat = 0;
  for (const p of pages) {
    if (p.warning) warnings.add(p.warning);
    // Use absolute beats so sustained notes and partial bars retain their chords.
    for (const bar of splitBars(p)) {
      const name = p.chords?.[bar.index];
      if (name) changes.set(Math.round((beat + bar.start) * 1e6), name);
      for (const c of p.changes?.[bar.index] || [])
        if (c.offset < bar.used)
          changes.set(Math.round((beat + bar.start + c.offset) * 1e6), c.name);
    }
    for (const n of p.notes) {
      notes.push({ ...n });
      beat += n.beats;
    }
  }
  const score = validate({
    ...first,
    notes,
    chords: [],
    pageCount: pages.length,
    warning: [...warnings].join(" "),
  });
  const bars = splitBars(score);
  score.changes = bars.map(() => []);
  let index = 0;
  for (const [at, name] of changes) {
    while (bars[index + 1] && Math.round(bars[index + 1].start * 1e6) <= at)
      index++;
    const offset = (at - Math.round(bars[index].start * 1e6)) / 1e6;
    if (offset > 0) score.changes[index].push({ offset, name });
  }
  score.chords = bars.map(
    (bar) => changes.get(Math.round(bar.start * 1e6)) || "",
  );
  return score;
}
export const pitch = (m, fifths = 0) => (m ? spelling(m, fifths).name : "쉼표");
export function example() {
  return {
    title: "별빛 산책",
    bpm: 104,
    fifths: 0,
    chords: ["C", "Dm", "C", "G", "F", "C", "G7", "C"],
    meter: "4/4",
    warning: "",
    notes: [
      [64, 1, "별"],
      [67, 1, "빛 "],
      [69, 1.5, "따"],
      [67, 0.5, "라 "],
      [65, 1, "한 "],
      [64, 1, "걸"],
      [62, 1.5, "음 "],
      [0, 0.5, ""],
      [60, 1, "달"],
      [64, 1, "빛 "],
      [67, 1.5, "따"],
      [69, 0.5, "라 "],
      [71, 1, "두 "],
      [69, 1, "걸"],
      [67, 1.5, "음 "],
      [0, 0.5, ""],
      [69, 1, "살"],
      [72, 1, "랑 "],
      [71, 1, "이"],
      [69, 1, "는 "],
      [67, 1, "밤"],
      [65, 1, "바"],
      [64, 1.5, "람 "],
      [0, 0.5, ""],
      [62, 1, "우"],
      [65, 1, "리 "],
      [64, 1, "함"],
      [62, 1, "께 "],
      [60, 3, "가"],
      [0, 1, ""],
    ].map(([midi, beats, lyric]) => ({ midi, beats, lyric })),
  };
}
