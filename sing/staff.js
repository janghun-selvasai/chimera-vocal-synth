import { pitch } from "./score.js";
const clef =
  '<path d="M13 66 C29 71 37 51 24 45 C13 40 8 55 17 58 C11 50 23 45 26 53 C30 65 9 69 7 52 C5 39 38 21 21 1 C7 13 18 39 21 58 L24 76 C26 89 7 88 10 78 C12 71 21 77 16 82 C21 83 24 80 22 73 L15 22 Q14 15 22 9 C28 24 2 33 2 51 Q1 62 13 66" fill="currentColor"/>';
function symbol(n, x) {
  if (!n.midi && n.beats >= 2)
    return (
      '<rect x="' +
      (x - 7) +
      '" y="' +
      (n.beats >= 4 ? 46 : 51) +
      '" width="14" height="5"/>' +
      (n.beats === 3 ? '<circle cx="' + (x + 12) + '" cy="51" r="2"/>' : "")
    );
  if (!n.midi && n.beats < 1)
    return (
      '<path d="M' +
      (x + 5) +
      ' 47l-7 19" stroke="currentColor" stroke-width="2"/><circle cx="' +
      (x - 1) +
      '" cy="49" r="3"/><path d="M' +
      (x - 3) +
      ' 51q6 4 9-5" stroke="currentColor" stroke-width="1.3" fill="none"/>'
    );
  if (!n.midi)
    return (
      '<path d="M' +
      x +
      ' 42l6 9 -6 7 6 8q-13 -6 -5 5q-11 -8 0 -8l-4 -6 6 -7Z"/>'
    );
  const step =
    (Math.floor(n.midi / 12) - 5) * 7 +
    [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][n.midi % 12];
  const y = 86 - step * 5,
    dir = y < 56 ? 1 : -1,
    dx = x - dir * 6,
    tip = y + dir * 30;
  let s = "";
  for (let l = 86; l <= y; l += 10)
    s += '<path stroke="currentColor" d="M' + (x - 11) + " " + l + 'h22"/>';
  for (let l = 26; l >= y; l -= 10)
    s += '<path stroke="currentColor" d="M' + (x - 11) + " " + l + 'h22"/>';
  if (pitch(n.midi).includes("♯"))
    s +=
      '<text x="' + (x - 16) + '" y="' + (y + 5) + '" font-size="16">♯</text>';
  s +=
    '<ellipse transform="translate(' +
    x +
    " " +
    y +
    ') rotate(-21)" rx="6.6" ry="4.1" stroke="currentColor" stroke-width="1.6" fill="' +
    (n.beats >= 2 ? "white" : "currentColor") +
    '"/>';
  if (n.beats < 4)
    s +=
      '<path d="M' +
      dx +
      " " +
      y +
      " V" +
      tip +
      '" stroke="currentColor" stroke-width="1.5"/>';
  for (let i = 0; i < (n.beats < 0.5 ? 2 : n.beats < 1 ? 1 : 0); i++)
    s +=
      '<path d="M' +
      dx +
      " " +
      (tip - i * dir * 6) +
      "q13 " +
      -dir * 8 +
      " 8 " +
      -dir * 17 +
      "q2 " +
      dir * 7 +
      " -8 " +
      dir * 10 +
      'Z"/>';
  if ([0.375, 0.75, 1.5, 3, 6].includes(n.beats))
    s += '<circle cx="' + (x + 13) + '" cy="' + (y - 3) + '" r="2"/>';
  return s;
}
export function staff(score, small) {
  const [num, den] = score.meter.split("/").map(Number),
    bar = (num * 4) / den;
  let total = 0,
    rows = [],
    row = [],
    first = 0;
  for (const [i, n] of score.notes.entries()) {
    const measure = Math.floor((total + 0.001) / bar);
    if (
      row.length &&
      (measure - first >= (small ? 1 : 2) || row.length >= (small ? 6 : 12))
    ) {
      rows.push(row);
      row = [];
      first = measure;
    }
    row.push({ n, i, measure });
    total += n.beats;
  }
  rows.push(row);
  return rows
    .map((r) => {
      const width = small ? 395 : 790,
        cell = (width - 90) / Math.max(r.length, small ? 4 : 8);
      const top = Math.min(
        ...r.map(({ n }) =>
          n.midi > 76 ? -Math.ceil((n.midi - 76) * 3.5) : 0,
        ),
      );
      const bottom = Math.max(
        ...r.map(({ n }) =>
          n.midi && n.midi < 58 ? Math.ceil((58 - n.midi) * 3.5) : 0,
        ),
      );
      let svg =
        '<svg viewBox="0 ' +
        top +
        " " +
        width +
        " " +
        (148 - top + bottom) +
        '" text-anchor="middle"><g stroke="#a7a6b5" stroke-width="1">' +
        Array.from(
          { length: 5 },
          (_, k) => '<path d="M5 ' + (36 + k * 10) + " H" + (width - 6) + '"/>',
        ).join("") +
        '<path d="M5 36v40 M' +
        (width - 6) +
        ' 36v40"/></g><text x="14" y="21" fill="#858599" font-size="12">' +
        (r[0].measure + 1) +
        '</text><g transform="translate(13 10)">' +
        clef +
        '</g><g font-family="Georgia" font-weight="bold" font-size="23"><text x="57" y="54">' +
        num +
        '</text><text x="57" y="74">' +
        den +
        "</text></g>";
      r.forEach(({ i, n, measure }, k) => {
        const left = 78 + cell * k,
          x = left + cell / 2;
        if (k && measure !== r[k - 1].measure)
          svg += '<path stroke="#aaa9ba" d="M' + left + ' 36v40"/>';
        // Only validated single Hangul syllables, spaces or hyphens enter this SVG.
        svg +=
          '<g data-i="' +
          i +
          '" role="button" aria-label="' +
          (i + 1) +
          "번 " +
          pitch(n.midi) +
          " " +
          n.lyric +
          '" tabindex="0"><rect class="highlight" x="' +
          (left + 2) +
          '" y="4" width="' +
          (cell - 4) +
          '" height="' +
          (132 + bottom) +
          '" rx="10"/><g class="note">' +
          symbol(n, x) +
          '<text x="' +
          x +
          '" y="' +
          (121 + bottom) +
          '" font-size="19" font-weight="600">' +
          n.lyric +
          "</text></g></g>";
      });
      return svg + "</svg>";
    })
    .join("");
}
