// Some notation programs emit individual Maestro glyphs at absolute text
// positions. Only accept that representation when the geometry and every
// measure can be verified. Other PDFs keep the normal image-analysis route.
import { unfold } from "./transcribe.js";
const rests = { "≈": 3, "‰": 6, Œ: 12, Ó: 24 };
const heads = ["œ", "˙", "ϖ"];
const nearest = (a, x) =>
  a.reduce(
    (best, p) =>
      Math.abs(p.x - x) < Math.abs((best?.x ?? Infinity) - x) ? p : best,
    null,
  );

export function readVector(ops, OPS) {
  const text = [],
    paths = [];
  let pos,
    size,
    transforms = 0;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const k = ops.fnArray[i],
      a = ops.argsArray[i];
    if (
      k === OPS.transform &&
      (++transforms > 1 || a[1] || a[2] || a[0] !== a[3])
    )
      return null;
    if (k === OPS.beginText) pos = null;
    if (k === OPS.setFont) size = a[1];
    if (k === OPS.setLeadingMoveText) pos = a;
    if (k === OPS.showText) {
      if (!pos || !size || text.length >= 5000) return null;
      text.push({
        x: pos[0],
        y: pos[1],
        size,
        s: a[0].map((g) => g.unicode).join(""),
      });
      pos = null;
    }
    if (k === OPS.constructPath && a[1]?.[0]) {
      if (paths.length >= 5000) return null;
      paths.push(a[1][0]);
    }
  }
  return decodePage(text, paths);
}
function decodePage(text, paths) {
  const rows = text.filter((t) => t.s === "%").sort((a, b) => b.y - a.y);
  if (!rows.length || rows.length > 15) return null;
  const size = rows[0].size;
  const header = text.filter((t) => t.y > rows[0].y + size * 2);
  const title = header
    .filter((t) => t.size > size * 1.2)
    .map((t) => t.s)
    .join("")
    .replace(/[\x00-\x1f]/g, " ")
    .trim();
  const bpm = Number(
    header
      .map((t) => t.s)
      .join("")
      .match(/q\s*=\s*(\d+)/)?.[1],
  );
  const bars = [];
  let fifths,
    stacked = false;
  for (const row of rows) {
    // The clef origin is G4. One scale step is half a staff space.
    // Work in staff units so page resolution has no effect on pitch.
    const u = row.size / 8,
      step = (y) => (y - row.y) / u + 2;
    const glyphs = text
      .filter((t) => step(t.y) > -18 && step(t.y) < 24)
      .sort((a, b) => a.x - b.x);
    const music = glyphs.filter((t) => Math.abs(t.size - size) < 0.1);
    const notes = music.filter((t) => heads.includes(t.s) || rests[t.s]);
    if (
      !notes.length ||
      !music.every(
        (t) =>
          heads.includes(t.s) ||
          rests[t.s] ||
          ["µ", "α", "β", "◊", "−", "ι", "Ι", "θ", "%", "∋", "("].includes(t.s),
      )
    )
      return null;
    const flats = music.filter((t) => t.s === "α" && t.x < notes[0].x).length;
    if (flats > 7 || (fifths !== undefined && fifths !== -flats)) return null;
    fifths = -flats;
    const lines = paths.filter(
      (p) => p.length === 6 && step(p[2]) > -18 && step(p[2]) < 22,
    );
    if (
      ![0, 2, 4, 6, 8].every((n) =>
        lines.some(
          (p) =>
            p[2] === p[5] &&
            Math.abs(step(p[2]) - n) < 0.12 &&
            p[4] - p[1] > row.size * 5,
        ),
      )
    )
      return null;
    const vertical = lines.filter((p) => p[1] === p[4]);
    const barsAt = vertical
      .filter(
        (p) => Math.abs(step(p[2]) - 8) < 0.1 && Math.abs(step(p[5])) < 0.1,
      )
      .map((p) => p[1])
      .sort((a, b) => a - b);
    const beams = paths.filter(
      (p) => p.length === 12 && step(p[2]) > -18 && step(p[2]) < 22,
    );
    const curves = paths.filter(
      (p) => p.length === 23 && step(p[2]) > -18 && step(p[2]) < 22,
    );
    // 8vb appears as a glyph followed by a dashed path, including on
    // continuation rows where the glyph is parenthesized.
    const octave = music.find((t) => t.s === "◊" && step(t.y) < 0);
    const dash =
      octave &&
      lines.find(
        (p) =>
          p[2] === p[5] &&
          p[1] > octave.x &&
          p[1] - octave.x < 10 * u &&
          Math.abs(step(p[2]) - step(octave.y)) < 2.5,
      );
    if (octave && !dash) return null;
    const lyric = glyphs.filter(
      (t) => step(t.y) < -6 && /^[가-힣-]$/.test(t.s),
    );
    const used = new Set();
    const dots = music.filter((t) => t.s === "−");
    const repeats = dots.filter((t) =>
      dots.some(
        (d) =>
          d !== t &&
          Math.abs(d.x - t.x) < 0.1 &&
          Math.abs(Math.abs(d.y - t.y) - 2 * u) < 0.2,
      ),
    );
    const chords = glyphs.filter(
      (t) => step(t.y) > 9 && step(t.y) < 20 && t.size < size * 0.8,
    );
    const ending = glyphs.find(
      (t) =>
        /^[12]$/.test(t.s) &&
        step(t.y) > 19 &&
        glyphs.some(
          (g) =>
            g.s === "." &&
            Math.abs(g.y - t.y) < 0.1 &&
            g.x > t.x &&
            g.x - t.x < 3 * u,
        ),
    );
    let left = row.x;
    for (const right of barsAt) {
      const inside = (t) => t.x > left && t.x < right;
      const items = notes.filter(inside);
      if (!items.length) {
        left = right;
        continue;
      }
      const start = items[0].x;
      const bar = { line: rows.indexOf(row) + 1, events: [] };
      const paired = repeats.filter(inside);
      if (paired.some((d) => d.x < start)) bar.repeatStart = true;
      if (paired.some((d) => d.x > items.at(-1).x)) bar.repeatEnd = true;
      if (ending && inside(ending)) bar.ending = Number(ending.s);
      const symbols = chords.filter(
        (t) => t.x > left - 1.5 * u && t.x < right - 1.5 * u,
      );
      const attacks = [];
      const accidentals = new Map();
      function pitchAt(x, y) {
        const pos = Math.round(step(y));
        if (Math.abs(step(y) - pos) > 0.13) return null;
        const d = pos + 2,
          degree = ((d % 7) + 7) % 7;
        const accidental = music.find(
          (a) =>
            ["µ", "α"].includes(a.s) &&
            Math.abs(a.y - y) < 0.1 &&
            x - a.x > 0 &&
            x - a.x < 4 * u,
        );
        if (accidental) accidentals.set(pos, accidental.s === "µ" ? 0 : -1);
        const alter =
          accidentals.get(pos) ??
          ([6, 2, 5, 1, 4, 0, 3].slice(0, flats).includes(degree) ? -1 : 0);
        return (
          60 + 12 * Math.floor(d / 7) + [0, 2, 4, 5, 7, 9, 11][degree] + alter
        );
      }
      let prevX = -Infinity;
      for (const t of items) {
        if (t.x - prevX < 0.2 * u) continue;
        prevX = t.x;
        const group = items.filter((g) => Math.abs(g.x - t.x) < 0.2 * u);
        if (group.length > 1) stacked = true;
        const { s, x, y } = group.reduce((a, b) => (b.y > a.y ? b : a));
        let midi = 0,
          ticks = rests[s] || 12,
          word = "";
        if (!rests[s]) {
          midi = pitchAt(x, y);
          if (midi === null) return null;
          const syllable = nearest(lyric, x);
          if (
            syllable &&
            Math.abs(syllable.x - x) < 2 * u &&
            !used.has(syllable)
          ) {
            used.add(syllable);
            word = syllable.s;
          } else if (
            curves.some(
              (p) => Math.abs(p[8] - x) < 1.6 * u && Math.abs(p[9] - y) < 2 * u,
            )
          )
            word = "+";
          if (s === "ϖ") ticks = 48;
          else if (s === "˙") ticks = 24;
          else {
            // Flags and beam strips at the remote end of the stem
            // distinguish quarter, eighth and sixteenth notes.
            const stem = vertical.find(
              (p) =>
                Math.min(Math.abs(p[1] - x - 2.48 * u), Math.abs(p[1] - x)) <
                  0.25 * u &&
                Math.abs(p[5] - p[2]) > 3 * u &&
                Math.min(p[2], p[5]) < y + u &&
                Math.max(p[2], p[5]) > y - u,
            );
            if (!stem) return null;
            const end =
              stem[1] > x + u
                ? Math.max(stem[2], stem[5])
                : Math.min(stem[2], stem[5]);
            const flag = music.find(
              (g) =>
                ["ι", "Ι", "θ"].includes(g.s) &&
                Math.abs(g.x - stem[1]) < 0.4 * u &&
                Math.abs(g.y - end) < 2.5 * u,
            );
            const count = beams.filter(
              (b) =>
                stem[1] >= Math.min(b[1], b[4]) - 0.1 &&
                stem[1] <= Math.max(b[1], b[4]) + 0.1 &&
                Math.min(Math.abs(b[2] - end), Math.abs(b[5] - end)) < 3 * u,
            ).length;
            ticks = 12 / 2 ** (flag ? (flag.s === "θ" ? 2 : 1) : count);
          }
        }
        if (
          dots.some(
            (d) =>
              !repeats.includes(d) &&
              d.x - x > 1.5 * u &&
              d.x - x < 4.7 * u &&
              Math.abs(y - d.y) < 1.5 * u,
          )
        )
          ticks *= 1.5;
        const lower = !!(midi && dash && x >= octave.x && x < dash[4]);
        const extra = [];
        for (const g of group) {
          if (g.y >= y) continue;
          if (!heads.includes(g.s)) return null;
          const pitch = pitchAt(g.x, g.y);
          if (pitch === null || pitch - (lower ? 12 : 0) < 36) return null;
          extra.push(pitch - (lower ? 12 : 0));
        }
        attacks.push({
          x,
          offset: bar.events.reduce((sum, n) => sum + n.ticks, 0) / 12,
        });
        bar.events.push({
          midi: lower ? midi - 12 : midi,
          ticks,
          lyric: word,
          lower,
          extra,
        });
      }
      if (
        bar.events.some(
          (n) =>
            !Number.isInteger(n.ticks) ||
            n.ticks < 2 ||
            !Number.isInteger(n.midi) ||
            n.midi < 0 ||
            n.midi > 88 ||
            (n.midi > 0 && n.midi < 36),
        ) ||
        bar.events.reduce((sum, n) => sum + n.ticks, 0) !== 48
      )
        return null;
      // Chord glyphs are centred over the attack. Measure their centre
      // before snapping to a beat, counting a vertical stack only once.
      bar.chord = "";
      for (const [i, root] of symbols.entries()) {
        if (!/^[A-G]$/.test(root.s)) continue;
        const group = [root];
        for (const t of symbols.slice(i + 1)) {
          if (/^[A-G]$/.test(t.s) || t.x - root.x >= 8 * u) break;
          group.push(t);
        }
        const name = group
          .map((t) => t.s)
          .join("")
          .replace("α", "b");
        const { offset } = nearest(attacks, (root.x + group.at(-1).x) / 2);
        if (!offset) bar.chord = name;
        else (bar.changes ??= []).push({ offset, name });
      }
      bars.push(bar);
      left = right;
    }
    if (
      used.size !== lyric.length ||
      !barsAt.length ||
      notes.at(-1).x >= barsAt.at(-1)
    )
      return null;
  }
  if (!bars.length || bars.length > 96 || (bpm && (bpm < 40 || bpm > 220)))
    return null;
  return { bars, title, bpm, fifths, stacked };
}
// Repeat marks refer to printed measures, not the local indices on a page.
// Resolve only after the user has chosen the pages and their order.
export function vectorScore(pages) {
  const bars = pages.flatMap((p) => p.bars);
  const index = (test) => bars.findIndex(test) + 1;
  const repeatStart = index((b) => b.repeatStart),
    repeatEnd = index((b) => b.repeatEnd);
  const firstEnding = index((b) => b.ending === 1),
    secondEnding = index((b) => b.ending === 2);
  const warnings = [];
  const first = pages[0];
  const complete =
    repeatStart &&
    repeatStart < repeatEnd &&
    ((!firstEnding && !secondEnding) ||
      (firstEnding > repeatStart &&
        firstEnding <= repeatEnd &&
        secondEnding === repeatEnd + 1)) &&
    bars.filter((b) => b.repeatStart).length === 1 &&
    bars.filter((b) => b.repeatEnd).length === 1;
  if (!complete && (repeatStart || repeatEnd || firstEnding || secondEnding))
    warnings.push("반복 기호의 짝이 없어 보이는 마디를 한 번씩 읽습니다.");
  if (pages.some((p) => p.stacked))
    warnings.push(
      "화음은 맨 위 음만 표시합니다. 가사 없는 구간에서는 아래 음도 함께 연주합니다.",
    );
  if (!first.bpm)
    warnings.push("템포 표시를 찾지 못해 112 BPM을 적용했습니다.");
  if (
    pages.some(
      (p) => p.fifths !== first.fifths || (p.bpm && p.bpm !== first.bpm),
    )
  )
    warnings.push("빠르기와 조표는 첫 장을 기준으로 표시합니다.");
  return unfold(
    {
      bars,
      title: first.title,
      bpm: first.bpm || 112,
      meter: "4/4",
      fifths: first.fifths,
      ...(complete
        ? { repeatStart, repeatEnd, firstEnding, secondEnding }
        : {}),
      warning: warnings.join(" "),
    },
    pages.length,
  );
}
