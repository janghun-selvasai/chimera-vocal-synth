import { spelling, splitBars, harmonize } from "./music.js";

// The same self-contained vector systems are used by the editor and the video.
const glyph = (code, x, y, scale = 1) =>
  '<path transform="translate(' +
  x +
  " " +
  y +
  ") scale(" +
  scale +
  ')" d="' +
  __MUSIC_GLYPHS__[code] +
  '"/>';
const line = (x, y, x2, y2, stroke = 1.25, color = "currentColor") =>
  '<path d="M' +
  x +
  " " +
  y +
  "L" +
  x2 +
  " " +
  y2 +
  '" stroke="' +
  color +
  '" stroke-width="' +
  stroke +
  '"/>';
const text = (x, y, s, size = 15, color = "currentColor") =>
  '<text x="' +
  x +
  '" y="' +
  y +
  '" font-size="' +
  size +
  '" font-weight="600" fill="' +
  color +
  '">' +
  s +
  "</text>";
const digits = (n, x, y) =>
  String(n)
    .split("")
    .map((d, i, ds) => glyph(0xe080 + Number(d), x - 8 * ds.length + 16 * i, y))
    .join("");
const yOf = (step) => 100 - step * 5;
const keySteps = [
  [6, 9, 5, 8, 4, 7, 3],
  [10, 7, 11, 8, 5, 9, 6],
];
function header(f, num, den, left) {
  let s = glyph(0xe050, 14, 80);
  for (let k = 0; k < Math.abs(f); k++)
    s += glyph(
      f < 0 ? 0xe260 : 0xe262,
      47 + 11 * k,
      yOf(keySteps[Number(f > 0)][k]),
    );
  return s + digits(num, left - 20, 60) + digits(den, left - 20, 80);
}
function tie(x, x2, y) {
  const w = x2 - x,
    h = Math.min(13, w * 0.25);
  return (
    '<path d="M' +
    x +
    " " +
    y +
    "q" +
    w / 2 +
    " " +
    h +
    " " +
    w +
    " 0q" +
    -w / 2 +
    " " +
    (h - 4) +
    " " +
    -w +
    ' 0Z" transform="translate(0 0)"/>'
  );
}
function shape(n) {
  const { x, y, beats } = n;
  const dot = [0.375, 0.75, 1.5, 3, 6].some((d) => Math.abs(d - beats) < 0.001);
  const duration = dot ? beats / 1.5 : beats;
  const flags =
    duration < 0.18 ? 3 : duration < 0.36 ? 2 : duration < 0.8 ? 1 : 0;
  let out = "";
  if (!n.midi)
    out += glyph(
      duration >= 4 ? 0xe4e3 : duration >= 2 ? 0xe4e4 : 0xe4e5 + flags,
      x - 5,
      duration >= 4 ? 60 : 70,
    );
  else {
    for (let p = 100; p <= y; p += 10) out += line(x - 10, p, x + 10, p);
    for (let p = 40; p >= y; p -= 10) out += line(x - 10, p, x + 10, p);
    if (n.acc != null)
      out += glyph(
        [0xe264, 0xe260, 0xe261, 0xe262, 0xe263][n.acc + 2],
        x - 18,
        y,
        0.9,
      );
    out += glyph(
      duration >= 4 ? 0xe0a2 : duration >= 2 ? 0xe0a3 : 0xe0a4,
      x - (duration >= 4 ? 8 : 5.9),
      y,
    );
    if (duration < 4) {
      const dir = n.dir ?? (y <= 70 ? 1 : -1),
        stem = x - dir * 5.35,
        tip = n.tip ?? y + dir * 32;
      out += line(stem, y, stem, tip);
      if (flags) {
        if (n.next) {
          const x2 = n.next.x - dir * 5.35,
            t2 = n.next.tip;
          for (let j = 0; j < Math.min(flags, n.next.flags); j++)
            out += line(
              stem,
              tip - dir * (2 + 6 * j),
              x2,
              t2 - dir * (2 + 6 * j),
              4,
            );
        }
        if (!n.next && !n.prev)
          out += glyph(0xe240 + 2 * (flags - 1) + Number(dir > 0), stem, tip);
        else
          for (
            let j = Math.max(n.prev?.flags || 0, n.next?.flags || 0);
            j < flags;
            j++
          )
            out += line(
              stem,
              tip - dir * (2 + 6 * j),
              stem + (n.next ? 8 : -8),
              tip - dir * (2 + 6 * j),
              4,
            );
      }
    }
    if (n.from) out += tie(n.barLeft + 1, x - 4, y + 6);
    if (n.to) out += tie(x + 4, n.barRight - 2, y + 6);
  }
  if (dot)
    out +=
      '<circle cx="' +
      (x + 11) +
      '" cy="' +
      (y % 10 === 0 ? y - 5 : y) +
      '" r="1.9"/>';
  return out;
}
function alignBeams(events, group) {
  let run = [];
  function flush() {
    if (run.length < 2) {
      run = [];
      return;
    }
    const first = run[0],
      last = run.at(-1);
    const dir = run.reduce((s, n) => s + n.y, 0) / run.length < 70 ? 1 : -1;
    const rise = Math.max(-7, Math.min(7, (last.y - first.y) * 0.45));
    const offset = (n) => (rise * (n.x - first.x)) / (last.x - first.x);
    const tip =
      (dir < 0 ? Math.min : Math.max)(...run.map((n) => n.y - offset(n))) +
      dir * 29;
    run.forEach((n, i) =>
      Object.assign(n, {
        dir,
        tip: tip + offset(n),
        next: run[i + 1],
        prev: run[i - 1],
      }),
    );
    run = [];
  }
  for (const n of events) {
    if (!n.midi || n.beats >= 0.8) {
      flush();
      continue;
    }
    if (
      run.length &&
      Math.floor((run[0].offset + 0.001) / group) !==
        Math.floor((n.offset + 0.001) / group)
    )
      flush();
    n.flags = n.beats < 0.18 ? 3 : n.beats < 0.36 ? 2 : 1;
    run.push(n);
  }
  flush();
}
export function staff(score, small = false) {
  const bars = splitBars(score),
    chords = harmonize(score, bars);
  const [num, den] = score.meter.split("/").map(Number),
    f = score.fifths || 0;
  const perLine = small ? 1 : 2,
    left = 84 + Math.abs(f) * 11;
  const rows = [];
  for (let i = 0; i < bars.length; i += perLine) {
    const row = bars.slice(i, i + perLine);
    const count = Math.max(...row.map((b) => b.parts.length));
    const bw = Math.max(
      310,
      Math.ceil(count * 36),
      (small ? 396 : 790) - left - 10 > 0
        ? ((small ? 396 : 790) - left - 10) / perLine
        : 0,
    );
    const width = left + perLine * bw + 10;
    const end = left + row.length * bw;
    let content = header(f, num, den, left),
      top = 0,
      bottom = 0,
      notes = "";
    for (let y = 50; y <= 90; y += 10)
      content += line(6, y, end, y, 1, "#9c9bac");
    content += line(6, 50, 6, 90);
    for (const [j, b] of row.entries()) {
      const x0 = left + j * bw,
        x1 = x0 + bw;
      const active = new Map();
      const events = b.parts.map((part, k) => {
        const { midi, beats, offset } = part;
        const { step, alt, key, name } = spelling(midi || 71, f);
        const before = active.get(step) ?? key;
        if (midi) active.set(step, alt);
        const lower = midi && score.notes[part.i].lower;
        const y = midi ? yOf(step + (lower ? 7 : 0)) : 70;
        top = Math.min(top, y - 40);
        bottom = Math.max(bottom, y - 105);
        const advance = (k, o) =>
          x0 +
          12 +
          (bw - 24) * ((0.5 * k) / b.parts.length + (0.5 * o) / b.size);
        const a = advance(k, offset),
          z = advance(k + 1, offset + beats);
        const x =
          !midi && beats === b.size
            ? (x0 + x1) / 2
            : a + Math.min(26, (z - a) * 0.5);
        return {
          ...part,
          lower,
          x,
          y,
          a,
          z,
          name,
          barLeft: x0,
          barRight: x1,
          acc: midi && before !== alt && !part.from ? alt : null,
        };
      });
      alignBeams(events, den === 8 && num % 3 === 0 ? 1.5 : num === 4 ? 2 : 1);
      content +=
        text(x0 + 9, 22, b.index + 1, 11, "#818396") +
        text(x0 + 42, 23, chords[b.index].name, 16, "#6654aa");
      for (const change of score.changes?.[b.index] || []) {
        const hit = events.find(
          (e) =>
            e.offset <= change.offset && change.offset < e.offset + e.beats,
        );
        if (hit)
          content += text(
            hit.a +
              ((hit.z - hit.a) * (change.offset - hit.offset)) / hit.beats +
              6,
            23,
            change.name,
            16,
            "#6654aa",
          );
      }
      if (!j) content += line(x0, 50, x0, 90, 1, "#9391a5");
      content += line(x1, 50, x1, 90, 1.3);
      if (b.index === bars.length - 1)
        content += line(x1 - 4, 50, x1 - 4, 90, 3.5);
      const baseline = 110 + Math.max(0, ...events.map((e) => e.y - 95));
      const hasOctave = events.some((n) => n.lower);
      const lyricY = hasOctave
        ? baseline + 36
        : 134 + Math.max(0, ...events.map((e) => e.y - 105));
      bottom = Math.max(bottom, lyricY - 134);
      for (const [index, n] of events.entries()) {
        if (n.lower && !events[index - 1]?.lower) {
          const last = events.slice(index).find((e) => !e.lower)?.a ?? x1;
          content += text(n.a + 12, baseline + 8, "8vb", 12, "#63568b");
          if (last - n.a > 32)
            content +=
              '<path d="M' +
              (n.a + 26) +
              " " +
              (baseline + 4) +
              "H" +
              (last - 3) +
              'v-5" stroke="#63568b" stroke-dasharray="4 3" fill="none"/>';
        }
        const w = Math.min(60, n.z - n.a - 2);
        const id =
          'data-i="' + n.i + '" data-at="' + n.at + '" data-x="' + n.x + '"';
        const tint =
          '<rect class="highlight" opacity=".66" x="' +
          (n.x - w / 2) +
          '" y="31" rx="9" width="' +
          w +
          '" height="114"/>';
        notes +=
          "<g " +
          id +
          ' role="button" tabindex="0" aria-label="' +
          (n.i + 1) +
          "번 " +
          (n.midi ? n.name : "쉼표") +
          " " +
          n.lyric +
          '">' +
          tint +
          '<rect fill="transparent" x="' +
          n.a +
          '" width="' +
          (n.z - n.a) +
          '" y="29" height="125"/><g class="note">' +
          shape(n) +
          text(n.x, lyricY, n.lyric, 19) +
          "</g></g>";
      }
    }
    rows.push(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ' +
        top +
        " " +
        width +
        " " +
        (154 + bottom - top) +
        '" text-anchor="middle" fill="currentColor" color="#202036"><g pointer-events="none">' +
        content +
        "</g>" +
        notes +
        "</svg>",
    );
  }
  return rows.join("");
}
