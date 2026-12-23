// Detect dark, filled noteheads with stems on near-horizontal printed staves.
// Only a pitch hint. The model still has to interpret clefs, key, rests and open heads.
export function staffHints(ctx) {
  const { width: w, height: h } = ctx.canvas;
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const dark = new Uint8Array(w * h),
    bands = [];
  for (let y = 0; y < h; y++) {
    let ink = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (rgba[i * 4 + 1] < 233) ink++;
      dark[i] = +(rgba[i * 4 + 1] < 140);
    }
    if (ink < 0.34 * w) continue;
    if (bands.at(-1)?.end === y - 1) bands.at(-1).end = y;
    else bands.push({ start: y, end: y });
  }
  const lines = bands.map((b) => (b.start + b.end) / 2);
  const hints = [];
  for (let k = 0; k + 4 < lines.length; k++) {
    const bottom = lines[k + 4],
      gap = (bottom - lines[k]) / 4;
    if (
      gap < 5 ||
      gap > 75 ||
      lines
        .slice(k, k + 5)
        .some((l, i) => Math.abs(lines[k] + gap * i - l) > gap * 0.16)
    )
      continue;
    k += 4;
    const candidates = [];
    const unit = Math.max(1, Math.round(gap / 8));
    for (let step = -6; step <= 14; step++) {
      const y = Math.round(bottom - (step * gap) / 2);
      if (y < gap || y >= h - gap) continue;
      for (let x = Math.round(gap * 2); x < w - gap; x += unit) {
        if (!dark[y * w + x]) continue;
        let fill = 0,
          blank = 0;
        for (let a = -2; a <= 2; a++)
          for (let b = -2; b <= 2; b++) {
            fill +=
              dark[
                (y + Math.round(b * gap * 0.14)) * w +
                  x +
                  Math.round(a * gap * 0.18)
              ];
            blank +=
              dark[
                (y + Math.round((b >= 0 ? 0.68 : -0.68) * gap)) * w +
                  x +
                  Math.round(a * gap * 0.14)
              ];
          }
        if (fill < 21 || blank > 12) continue;
        let stem = 0;
        for (const sign of [-1, 1])
          for (
            let offset = Math.round(0.37 * gap);
            offset <= 0.82 * gap;
            offset++
          ) {
            let length = 0;
            for (let t = 1; t <= 10; t++)
              length +=
                dark[
                  (y - Math.round(sign * gap * t * 0.21)) * w +
                    x +
                    sign * offset
                ] || 0;
            stem = Math.max(stem, length);
          }
        if (stem < 8) continue;
        candidates.push({ x, step, score: fill - blank + stem });
      }
    }
    const found = [];
    for (const c of candidates.sort((a, b) => b.score - a.score)) {
      if (!found.some((f) => Math.abs(f.x - c.x) < gap * 1.05)) found.push(c);
      if (found.length > 64) break;
    }
    if (found.length >= 2)
      hints.push(found.sort((a, b) => a.x - b.x).map((c) => c.step));
    if (hints.length >= 12) break;
  }
  return hints;
}
