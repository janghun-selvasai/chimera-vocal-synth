import { holds, type BreakAnalysis } from "./breakLesson.ts";
import { checkpoints, type Inspection } from "./foldLesson.ts";
import type { Utterance } from "./synthesize.ts";

const mint = "#7ce3ca",
  orange = "#ffb479",
  pale = "#c7d6e0";
function surface(canvas: HTMLCanvasElement) {
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  const dpr = Math.min(devicePixelRatio, 2);
  if (
    canvas.width !== Math.round(w * dpr) ||
    canvas.height !== Math.round(h * dpr)
  ) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const c = canvas.getContext("2d")!;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  c.font = "12px system-ui, sans-serif";
  c.textAlign = "left";
  c.lineJoin = "round";
  c.lineCap = "round";
  return { c, w, h };
}

// A coronal schematic. The two widths are sampled from the same integration
// steps as the airflow. The fixed model exposes a single area, not two edges.
export function section(
  canvas: HTMLCanvasElement,
  pair: boolean,
  lower: number,
  upper: number,
  flow: number,
) {
  const { c, w, h } = surface(canvas);
  const mid = w / 2;
  const scale = Math.min(w * 0.082, 39);
  const top = h * 0.34,
    bottom = h * 0.66;
  const u = Math.min(w * 0.19, scale * upper),
    l = Math.min(w * 0.19, scale * lower);
  c.textAlign = "center";
  c.fillStyle = pale;
  c.fillText("입 쪽", mid, 21);
  c.fillText("폐 쪽", mid, h - 12);
  for (const sign of [-1, 1]) {
    c.save();
    c.translate(mid, 0);
    c.scale(sign, 1);
    const wall = mid * 0.89;
    const fill = c.createLinearGradient(0, top - 28, 0, bottom + 32);
    fill.addColorStop(0, "#155659");
    fill.addColorStop(0.37, "#1f4148");
    fill.addColorStop(0.68, "#493739");
    fill.addColorStop(1, "#6a4034");
    c.beginPath();
    c.moveTo(wall, top - 29);
    c.bezierCurveTo(wall * 0.59, top - 26, u, top - 27, u, top);
    c.bezierCurveTo(u, h * 0.52, l, h * 0.48, l, bottom);
    c.bezierCurveTo(
      l,
      bottom + 25,
      wall * 0.74,
      bottom + 25,
      wall,
      bottom + 29,
    );
    c.closePath();
    c.fillStyle = fill;
    c.fill();
    c.lineWidth = 1.4;
    c.strokeStyle = "#63828b";
    c.stroke();
    for (const [x, y, color] of [
      [u, top, mint],
      [l, bottom, orange],
    ] as const) {
      if (!pair) continue;
      c.beginPath();
      c.arc(x + 11, y, 7, 0, 2 * Math.PI);
      c.fillStyle = color;
      c.fill();
      c.beginPath();
      c.moveTo(x + 20, y);
      for (let j = 0; j < 12; j++)
        c.lineTo(
          x + 20 + ((wall - x - 24) * (j + 1)) / 12,
          y + (j % 2 ? 4 : -4),
        );
      c.lineTo(wall, y);
      c.strokeStyle = color;
      c.lineWidth = 1.25;
      c.stroke();
    }
    c.restore();
  }
  c.textAlign = "left";
  if (pair) {
    c.fillStyle = mint;
    c.fillText("위쪽", 10, top - 36);
    c.fillStyle = orange;
    c.fillText("아래쪽", 10, bottom + 44);
  } else {
    c.fillStyle = pale;
    c.fillText("단일 개구", 10, top - 36);
  }
  // Arrow direction and length encode the signed port flow.
  if (Math.abs(flow) > 1) {
    const dir = Math.sign(flow),
      dy = Math.min(h * 0.46, 18 + Math.sqrt(Math.abs(flow)) * 2.6);
    const end = h / 2 - (dir * dy) / 2;
    c.beginPath();
    c.moveTo(mid, h - end);
    c.lineTo(mid, end);
    c.moveTo(mid - 4, end + dir * 7);
    c.lineTo(mid, end);
    c.lineTo(mid + 4, end + dir * 7);
    c.strokeStyle = "#95d5ff";
    c.lineWidth = 2.6;
    c.stroke();
  }
}

export function trace(
  canvas: HTMLCanvasElement,
  take: Utterance | undefined,
  pair: boolean,
  start: number,
  time: number,
) {
  const { c, w, h } = surface(canvas);
  const n = 384,
    span = 0.032;
  const data = take?.foldTrace;
  const at = Math.round(start * 12000);
  const left = 12,
    right = w - 12;
  for (let i = 0; i <= 8; i++) {
    const x = left + ((right - left) * i) / 8;
    c.strokeStyle = "#203541";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(x, 26);
    c.lineTo(x, h - 9);
    c.stroke();
  }
  c.textAlign = "left";
  c.fillStyle = mint;
  c.fillText(pair ? "위쪽 열림" : "성문 면적", left, 17);
  if (pair) {
    c.fillStyle = orange;
    c.fillText("아래쪽 열림", left + 78, 17);
  }
  c.fillStyle = pale;
  c.fillText("출력 파형", left, 101);
  function curve(color: string, y: (i: number) => number) {
    c.strokeStyle = color;
    c.lineWidth = 1.4;
    c.beginPath();
    for (let j = 0; j < n; j++)
      c.lineTo(left + ((right - left) * j) / (n - 1), y((at + j) * 4));
    c.stroke();
  }
  if (data && take) {
    if (pair) {
      curve(mint, (i) => 80 - 30 * (data[i + 1] ?? 0));
      curve(orange, (i) => 80 - 30 * (data[i] ?? 0));
    } else curve(mint, (i) => 80 - 56 * Math.min(1, (data[i + 2] ?? 0) / 0.24));
    let peak = 0.003;
    for (let j = 0; j < 4 * n; j++)
      peak = Math.max(peak, Math.abs(take.samples[at * 4 + j] ?? 0));
    curve("#95d5ff", (i) => 133 - (30 * (take.samples[i] ?? 0)) / peak);
    const x =
      left + (right - left) * Math.min(1, Math.max(0, (time - start) / span));
    c.fillStyle = "#f4f9fa";
    c.fillRect(x, 24, 1, h - 30);
  } else {
    c.fillStyle = "#36505d";
    c.fillRect(left, 80, right - left, 1);
    c.fillRect(left, 133, right - left, 1);
  }
}

// Hann-windowed Goertzel bins over precisely the 32 ms in the scope.
// Each bin spans 31.25 Hz. Use a fixed dBFS scale across both sources.
const window32 = Float64Array.from(
  { length: 1536 },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 1535),
);
const poles = Float64Array.from(
  { length: 160 },
  (_, i) => 2 * Math.cos((2 * Math.PI * (i + 1)) / 1536),
);
export function spectrum(
  canvas: HTMLCanvasElement,
  take: Utterance | undefined,
  start: number,
) {
  const { c, w, h } = surface(canvas);
  c.fillStyle = pale;
  c.fillText("출력 스펙트럼", 12, 17);
  c.textAlign = "right";
  c.fillText("0 – 5 kHz", w - 12, 17);
  const dx = (w - 24) / poles.length;
  c.fillStyle = "#264252";
  for (let j = 0; j < 3; j++) c.fillRect(12, h - 10 - j * 25, w - 24, 1);
  if (!take) return;
  const base = Math.round(start * 12000) * 4;
  c.fillStyle = "#7ce3ca";
  for (let i = 0; i < poles.length; i++) {
    let a = 0,
      b = 0;
    const pole = poles[i];
    for (let j = 0; j < window32.length; j++) {
      const next = (take.samples[base + j] ?? 0) * window32[j] + pole * a - b;
      b = a;
      a = next;
    }
    const power = Math.max(0, a * a + b * b - pole * a * b) / (384 * 384);
    const height = Math.max(
      0,
      Math.min(54, 54 + 7.5 * Math.log10(power + 1e-12)),
    );
    c.fillRect(12 + i * dx, h - 10 - height, Math.max(1, dx - 0.55), height);
  }
}

export function overview(
  canvas: HTMLCanvasElement,
  analysis: Inspection | undefined,
  time: number,
  duration: number,
  pitch = false,
) {
  const { c, w, h } = surface(canvas);
  const x = (t: number) => 12 + ((w - 24) * t) / duration;
  const top = 48,
    bottom = h - 23;
  c.fillStyle = mint;
  c.fillText(pitch ? "진동수" : "폐 압력", 12, 18);
  c.fillStyle = orange;
  c.fillText("접촉 비율", 76, 18);
  c.fillStyle = pale;
  c.textAlign = "right";
  const center = analysis?.series[140]?.hz ?? 0;
  c.fillText(pitch ? "±100센트 / 100%" : "12 cmH₂O / 100%", w - 12, 18);
  if (!analysis) return;
  const { series, peak } = analysis;
  c.textAlign = "center";
  for (let i = 0; i < duration; i++) {
    c.fillStyle = "#233745";
    c.fillRect(x(i), top, 1, bottom - top);
    c.fillStyle = pale;
    c.fillText(i + "s", x(i), h - 6);
  }
  c.fillStyle = "#233745";
  c.fillRect(12, bottom, w - 24, 1);
  for (const [i, at] of checkpoints.entries()) {
    c.fillStyle = "#20333f";
    c.fillRect(x(at - 0.12), top, x(0.24) - x(0), bottom - top);
    c.fillStyle = pale;
    c.fillText(["①", "②", "③"][i], x(at), 40);
  }
  if (peak !== undefined) {
    c.fillStyle = mint;
    c.fillRect(x(peak), top, 1, bottom - top);
    c.fillText("첫 떨림", Math.max(28, x(peak)), 40);
  }
  for (const key of ["pressure", "contact"] as const) {
    c.strokeStyle = key === "pressure" ? mint : orange;
    c.beginPath();
    c.lineWidth = 1.8;
    series.forEach((frame, i) => {
      const fraction =
        key === "contact"
          ? frame.contact
          : !pitch
            ? frame.pressure / 12
            : !center || !frame.hz
              ? 0
              : Math.min(
                  1,
                  Math.max(0, 0.5 + 6 * Math.log2(frame.hz / center)),
                );
      c.lineTo(
        x(Math.min(i / 100, duration)),
        bottom - (bottom - top) * fraction,
      );
    });
    c.stroke();
  }
  c.fillStyle = "white";
  c.fillRect(x(time) - 1, top - 4, 2, bottom - top + 8);
}

// A fixed vertical scale keeps each cycle's growth visible across attacks.
export function growth(
  canvas: HTMLCanvasElement,
  data: Float32Array,
  peak: number,
  touch: number | undefined,
) {
  const { c, w, h } = surface(canvas);
  const start = Math.round(peak * 12000) - 120;
  const x = (i: number) => 12 + ((w - 24) * (i - start)) / 600;
  c.fillStyle = mint;
  c.fillText("위쪽", 12, 17);
  c.fillStyle = orange;
  c.fillText("아래쪽", 54, 17);
  c.fillStyle = pale;
  c.textAlign = "right";
  c.fillText("첫 떨림 전후 50 ms", w - 12, 17);
  c.fillStyle = "#33444f";
  c.fillRect(12, h - 25, w - 24, 1);
  for (const offset of [0, 1]) {
    c.strokeStyle = offset ? mint : orange;
    c.lineWidth = 1.6;
    c.beginPath();
    for (let i = start; i <= start + 600; i++)
      c.lineTo(x(i), h - 25 - 34 * (data[i * 4 + offset] ?? 0));
    c.stroke();
  }
  function mark(t: number, label: string, right: boolean) {
    const pos = x(Math.round(t * 12000));
    if (pos > w - 12) return;
    c.fillStyle = pale;
    c.fillRect(pos, 26, 1, h - 46);
    c.textAlign = right ? "right" : "left";
    c.fillText(label, pos + (right ? -3 : 3), h - 6);
  }
  mark(peak, "첫 떨림", true);
  if (touch !== undefined) mark(touch, "접촉", x(touch * 12000) > w - 46);
}

export function sweep(
  canvas: HTMLCanvasElement,
  data: BreakAnalysis | undefined,
  time: number,
  duration: number,
) {
  const { c, w, h } = surface(canvas);
  const left = 13,
    right = w - 13,
    top = 46,
    bottom = h - 68;
  const x = (s: number) => left + ((right - left) * s) / duration;
  c.fillStyle = mint;
  c.fillText("폐 압력", left, 18);
  c.fillStyle = orange;
  c.fillText("진동수", left + 59, 18);
  if (!data) return;
  const { frames, events } = data;
  const ceiling = Math.max(
    100,
    100 * Math.ceil(Math.max(...frames.map((f) => f.hz)) / 100),
  );
  c.textAlign = "right";
  c.fillStyle = pale;
  c.fillText("12 cmH₂O / " + ceiling + " Hz", right, 18);
  c.fillStyle = "#223a48";
  c.fillRect(left, bottom, right - left, 1);
  for (let s = 0; s < duration; s++) {
    c.fillStyle = "#223a48";
    c.fillRect(x(s), top, 1, bottom - top);
    c.textAlign = "center";
    c.fillStyle = pale;
    c.fillText(s + "s", x(s), bottom + 16);
  }
  for (const [j, t] of holds.entries()) {
    c.fillStyle = "#1e3443";
    c.fillRect(x(t - 0.12), top, x(0.24) - left, bottom - top);
    c.fillStyle = pale;
    c.fillText(j ? "②" : "①", x(t), 39);
  }
  for (const key of ["pressure", "hz"] as const) {
    c.lineWidth = 2;
    c.strokeStyle = key === "hz" ? orange : mint;
    c.beginPath();
    let active = false;
    frames.forEach((f, i) => {
      if (key === "hz" && !f.hz) {
        active = false;
        return;
      }
      const y =
        bottom - ((bottom - top) * f[key]) / (key === "hz" ? ceiling : 12);
      if (active) c.lineTo(x(i / 100), y);
      else c.moveTo(x(i / 100), y);
      active = true;
    });
    c.stroke();
  }
  for (const e of events) {
    const pos = x(e.time);
    c.fillStyle = "#fff1ca";
    c.fillRect(pos, top, 1, bottom - top);
    c.fillText(e.to > e.from ? "↗" : "↘", pos, 39);
  }
  c.textAlign = "left";
  c.fillStyle = "#9bcaff";
  c.fillText("느린 진동", left, h - 26);
  c.fillStyle = "#f2adca";
  c.fillText("빠른 진동", left + 80, h - 26);
  frames.forEach((f, i) => {
    if (!f.hz) return;
    const start = Math.round(x(i / 100)),
      width = Math.round(x((i + 1) / 100)) - start;
    c.fillStyle = "#9bcaff";
    c.fillRect(start, h - 18, width, 10);
    c.fillStyle = "#f2adca";
    c.fillRect(start, h - 18, width, f.share * 10);
  });
  c.fillStyle = "white";
  c.fillRect(x(time) - 1, top - 3, 2, bottom - top + 7);
  c.fillRect(x(time) - 1, h - 21, 2, 16);
}
