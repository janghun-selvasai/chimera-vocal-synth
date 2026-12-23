export const properties = {
  title: { type: "string" },
  bpm: { type: "integer" },
  meter: { type: "string" },
  warning: { type: "string" },
  notes: {
    type: "array",
    items: {
      type: "object",
      properties: {
        midi: { type: "integer" },
        beats: { type: "number" },
        lyric: { type: "string" },
      },
      required: ["midi", "beats", "lyric"],
      additionalProperties: false,
    },
  },
};
export const schema = {
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
};
export const seconds = (score) =>
  (score.notes.reduce((t, n) => t + n.beats, 0) * 60) / score.bpm;
export function validate(score) {
  if (
    !score ||
    !Array.isArray(score.notes) ||
    !score.notes.some((n) => n?.midi)
  )
    throw Error("멜로디를 찾지 못했어요. 음표가 선명한 악보를 선택해 주세요.");
  if (score.notes.length > 128 || seconds(score) > 90)
    throw Error("한 번에 128개 음표와 쉼표, 90초 이내로 나눠 주세요.");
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
    if (!n.midi) n.lyric = "";
    else if (n.lyric === "-" && !held) n.lyric = "라";
    else if (typeof n.lyric !== "string" || !/^([가-힣] ?|-)$/.test(n.lyric))
      n.lyric = "라";
    held = !!n.midi;
  }
  return {
    title: String(score.title || "새 악보").slice(0, 70),
    bpm: score.bpm,
    meter: score.meter,
    warning: String(score.warning || "").slice(0, 250),
    notes: score.notes,
  };
}
export const pitch = (m) =>
  m
    ? ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][
        m % 12
      ] +
      (Math.floor(m / 12) - 1)
    : "쉼표";
export function example() {
  return {
    title: "별빛 산책",
    bpm: 104,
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
