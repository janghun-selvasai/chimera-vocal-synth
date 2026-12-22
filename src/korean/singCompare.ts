import { tuneVowels, tractAt } from "./performance.ts";
import { VoiceModel } from "../ui/analysis.ts";
import { PRESETS } from "../ui/body.ts";
type Series = ReturnType<typeof tractAt>[];
import { lines, type anthemScore } from "./anthem.ts";
import {
  matchPair,
  measureHigh,
  names,
  phrases,
  rehearsal,
  singerSource,
  styles,
  type Practice,
} from "./highNotes.ts";
import { synthesize, playbackAt, type Utterance } from "./synthesize.ts";
import { speechUrl } from "./speechAudio.ts";
import type { MouthStage } from "./poseGuide.ts";
import { NEUTRAL } from "../wasm/engine.ts";
import type { BodyName } from "../worklet/protocol.ts";

const get = <T extends HTMLElement = HTMLElement>(key: string) =>
  document.getElementById("high-" + key) as T;
const button = (key: string) => get<HTMLButtonElement>(key);
const ink = ["#7ce3ca", "#ffb67c"];
const duration = (p: Practice) => p.plan.end + 0.16;

function draw(
  canvas: HTMLCanvasElement,
  p: Practice,
  takes: Utterance[],
  time: number,
  traces: Series[],
  focus: number,
) {
  const tract = traces.length > 0;
  const w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = Math.min(devicePixelRatio, 2);
  if (
    canvas.width !== Math.round(w * scale) ||
    canvas.height !== Math.round(h * scale)
  ) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  const c = canvas.getContext("2d")!;
  c.setTransform(scale, 0, 0, scale, 0, 0);
  c.clearRect(0, 0, w, h);
  const x = (t: number) => 8 + ((w - 16) * t) / duration(p);
  const y = (hz: number) =>
    Math.min(119, Math.max(28, 85 - 66 * Math.log2(hz / p.high.hz)));
  const segment = p.plan.segments.filter((s) => s.kind === "vowel")[focus];
  const left = x(segment.t0),
    right = x(segment.t1);
  c.fillStyle = "#203943";
  c.fillRect(left, 27, right - left, 178);
  c.font = "12px system-ui";
  c.textAlign = "left";
  c.fillStyle = "#d5e2e8";
  c.fillText(tract ? "첫 공명 F1" : "성대 진동수", 8, 16);
  c.fillText(tract ? "턱 열림 · 모델값" : "폐 압력", 8, 145);
  c.textAlign = "right";
  c.fillText(
    tract ? "0 – 1200 Hz" : "목표 " + Math.round(p.high.hz) + " Hz",
    w - 8,
    16,
  );
  c.fillText(tract ? "0 – 2.6" : "0 – 8 cmH₂O", w - 8, 145);
  c.textAlign = "center";
  for (const t of [121, 205]) {
    c.fillStyle = "#345362";
    c.fillRect(8, t, w - 16, 1);
  }
  for (const n of p.notes) {
    const a = x(n.start - p.start),
      b = x(Math.min(n.end - p.start, p.plan.end));
    c.fillStyle = n === p.high ? "white" : "#c8d7e0";
    c.fillText(lines[n.line].replaceAll(" ", "")[n.syllable], (a + b) / 2, 225);
    if (tract) continue;
    c.setLineDash([4, 4]);
    c.strokeStyle = "#d5e2e8";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(a, y(n.hz));
    c.lineTo(b, y(n.hz));
    c.stroke();
    c.setLineDash([]);
  }
  for (const [k, take] of takes.entries()) {
    c.strokeStyle = ink[k];
    c.lineWidth = k === 0 ? 3 : 1.8;
    for (const pitch of [true, false]) {
      c.beginPath();
      let connected = false;
      take.frames.forEach(({ t }, j) => {
        const point = traces[k]?.[j];
        if (tract ? !point : pitch && (!t.f0 || t.voicing < 0.35)) {
          connected = false;
          return;
        }
        const ordinate = point
          ? pitch
            ? 121 - (point.f1 * 94) / 1200
            : 205 - (56 * point.jaw) / 2.6
          : pitch
            ? y(t.f0)
            : 205 - 7 * t.pLung;
        if (connected) c.lineTo(x(j / 100), ordinate);
        else c.moveTo(x(j / 100), ordinate);
        connected = true;
      });
      c.stroke();
    }
  }
  c.fillStyle = "white";
  c.fillRect(x(time), 26, 1.4, 179);
}

export function setupCompare(
  stage: MouthStage,
  who: () => BodyName,
  music: () => ReturnType<typeof anthemScore>,
  audio: () => AudioContext,
) {
  let index = 0,
    p: Practice,
    job: AbortController | undefined;
  let source: AudioBufferSourceNode | undefined,
    raf = 0,
    time = 0,
    selected = 1,
    origin = 0;
  let takes: Utterance[] = [],
    matched: Float32Array<ArrayBuffer>[] = [];
  let open = false,
    resonance = false;
  let traces: Series[] = [];
  let focus = 0;
  const focusWord = () => {
    const n = p.notes[focus];
    return lines[n.line].replaceAll(" ", "")[n.syllable];
  };
  const label = (i: number) =>
    resonance ? ["기본 입모양", "자동 조절"][i] : names[styles[i]];
  const originals = ["heading", "info", "caption"].map(
    (k) => get(k).textContent,
  );
  const aria = get("graph").getAttribute("aria-label")!;
  const mid = (note: number) => {
    const v = p.plan.segments.filter((s) => s.kind === "vowel")[note];
    return (v.t0 + v.t1) / 2;
  };
  const canvas = get<HTMLCanvasElement>("graph"),
    seek = get<HTMLInputElement>("seek"),
    save = get<HTMLAnchorElement>("save");
  const status = get("status");
  const song = (id: string) => document.getElementById("song-" + id)!;
  const choices = phrases.map((item, i) => {
    const b = document.createElement("button");
    b.textContent = item.words;
    b.onclick = () => {
      if (index !== i) {
        index = i;
        show();
      }
    };
    get("phrases").append(b);
    return b;
  });

  function render(dt = 0) {
    if (!open) return;
    const frame = takes[selected] && playbackAt(takes[selected], time);
    const t = frame?.telemetry.t;
    stage.draw(frame?.pose ?? NEUTRAL, dt, undefined, frame?.telemetry ?? null);
    const n = p.notes.find(
      (n) => time + p.start >= n.start && time + p.start < n.end,
    );
    song("syllable").textContent = n
      ? lines[n.line].replaceAll(" ", "")[n.syllable]
      : "·";
    song("note").textContent = n
      ? "목표 " + Math.round(n.hz) + " Hz"
      : "최고음 " + Math.round(p.high.hz) + " Hz";
    song("flow").textContent = t
      ? "성대 " +
        (t.voicing > 0.35 && t.f0 ? Math.round(t.f0) + " Hz" : "—") +
        " · 폐 압력 " +
        t.pLung.toFixed(1) +
        " cmH₂O"
      : "같은 구절을 두 가지 발성으로 비교합니다.";
    song("phase").textContent = frame
      ? label(selected) + " · " + time.toFixed(2) + "초"
      : "고음 비교";
    styles.forEach((key, i) =>
      button(key).setAttribute(
        "aria-pressed",
        String(!!frame && i === selected),
      ),
    );
    seek.value = String(time);
    const ix = Math.round(time * 100);
    const point = traces[selected]?.[ix];
    song("res").textContent = point
      ? "F1 " + point.f1 + " · F2 " + point.f2 + " Hz"
      : "";
    draw(canvas, p, takes, time, traces, focus);
    get("poses").hidden = !resonance || !traces.length;
    ["fixed", "auto"].forEach((k, i) =>
      button(k).setAttribute("aria-pressed", String(selected === i)),
    );
    const values = get("read");
    if (!takes.length) values.replaceChildren();
    for (const [i, take] of takes.entries()) {
      const f = take.frames[Math.round(time * 100)]?.t;
      if (!f) continue;
      const span =
        (values.children[i] as HTMLElement) ?? document.createElement("span");
      span.style.color = ink[i];
      const r = traces[i]?.[ix];
      span.textContent = resonance
        ? label(i) +
          (r
            ? "　F1 " +
              r.f1 +
              " Hz · F2 " +
              r.f2 +
              " Hz · 턱 " +
              r.jaw.toFixed(2) +
              " · 혀 높이 " +
              r.tongue.toFixed(2)
            : "　모음 밖")
        : label(i) +
          "　" +
          (f.voicing > 0.35 && f.f0 ? Math.round(f.f0) + " Hz" : "—") +
          " · " +
          f.pLung.toFixed(1) +
          " cmH₂O";
      if (!span.isConnected) values.append(span);
    }
  }

  function stop() {
    job?.abort();
    job = undefined;
    cancelAnimationFrame(raf);
    if (source) {
      source.onended = null;
      source.stop();
      source.disconnect();
      source = undefined;
    }
    button("stop").disabled = true;
  }
  function leave() {
    stop();
    open = false;
    takes = [];
    traces = [];
    matched = [];
    if (!save.hidden) URL.revokeObjectURL(save.href);
    save.hidden = true;
    save.removeAttribute("href");
  }
  // Splice only on playback. Retain the local time map for the vocal tract.
  function build(order: number[], only: boolean) {
    const rate = takes[0].rate;
    const seg = p.plan.segments.filter((s) => s.kind === "vowel")[focus];
    const from = only ? Math.round(seg.t0 * rate) : 0;
    const to = only ? Math.round(seg.t1 * rate) : matched[0].length;
    const size = to - from,
      gap = Math.round(0.28 * rate);
    const samples = new Float32Array(
      size * order.length + gap * (order.length - 1),
    );
    order.forEach((k, i) => {
      const offset = i * (size + gap);
      samples.set(matched[k].subarray(from, to), offset);
      if (only)
        for (let j = 0; j < rate * 0.012; j++) {
          const weight = j / (rate * 0.012);
          samples[offset + j] *= weight;
          samples[offset + size - 1 - j] *= weight;
        }
    });
    return { samples, rate, from, size, gap };
  }
  function show(tract = resonance) {
    leave();
    resonance = tract;
    get("section").textContent = tract ? "비교할 구절" : "최고음 구간";
    get("only").textContent = tract ? "차이 큰 모음 듣기" : "고음만 듣기";
    get("play").textContent = tract
      ? "고정 → 자동 듣기"
      : "숙련자 → 초보자 듣기";
    get("heading").textContent = tract
      ? "모음에 따라 달라지는 공명"
      : originals[0];
    get("info").textContent = tract
      ? "선은 모음을 내는 동안의 첫 공명과 턱 열림입니다. F1과 F2는 성도 단면으로 계산한 첫 두 공명 주파수입니다. 턱과 혀 높이는 모형 좌표로, 값이 클수록 턱이 열리거나 혀가 높아집니다."
      : originals[1];
    get("caption").textContent = tract
      ? "같은 숙련자 발성으로 부릅니다. 고정은 모음마다 원래 입모양을 유지하고, 자동은 음높이에 맞춰 턱·혀·입술을 움직입니다. 두 소리의 평균 음량을 맞췄습니다."
      : originals[2];
    canvas.setAttribute(
      "aria-label",
      tract
        ? "두 입모양의 첫 공명 주파수와 턱 열림. 눌러 같은 시점 비교"
        : aria,
    );
    styles.forEach((key, i) => {
      const b = button(key);
      b.querySelector("strong")!.textContent = label(i) + " 듣기";
      b.querySelector("span")!.textContent = (
        tract
          ? ["모음별 고정", "음높이에 맞춤"]
          : ["고른 숨", "강하게 밀어낸 숨"]
      )[i];
    });
    get("legend").innerHTML =
      "<b>━ " +
      label(0) +
      "</b>　<i>━ " +
      label(1) +
      "</i>" +
      (tract ? "" : "　┄ 목표음");
    open = true;
    stage.resetTrails();
    p = rehearsal(music(), index, "trained");
    focus = p.notes.indexOf(p.high);
    time = p.high.start - p.start;
    selected = 1;
    seek.disabled = true;
    seek.max = String(duration(p));
    choices.forEach((b, i) =>
      b.setAttribute("aria-pressed", String(i === index)),
    );
    get("target").textContent =
      "‘" +
      phrases[index].syllable +
      "’ · D" +
      (Math.floor(p.high.midi / 12) - 1) +
      " · " +
      Math.round(p.high.hz) +
      " Hz";
    get("explain").textContent = tract
      ? "모음마다 두 입모양의 F1을 비교합니다. 재생을 마치면 차이가 가장 큰 모음을 표시합니다."
      : "합성 후 그래프를 눌러 두 조건의 같은 시점에서 성대 진동수와 폐 압력을 확인하세요.";
    for (const key of styles) get(key + "-data").textContent = "계산 전";
    status.textContent = "듣기를 누르면 두 발성을 합성합니다.";
    render();
  }

  async function play(order: number[], only = false) {
    stop();
    const current = new AbortController();
    job = current;
    button("stop").disabled = false;
    try {
      const ctx = audio();
      await ctx.resume();
      current.signal.throwIfAborted();
      if (!takes.length) {
        const pair: Utterance[] = [];
        for (const key of styles) {
          const phrase = rehearsal(music(), index, resonance ? "trained" : key);
          status.textContent =
            label(pair.length) + "의 ‘" + phrases[index].words + "’ 합성 중…";
          const result = await synthesize(
            resonance && pair.length
              ? tuneVowels(phrase.plan, who())
              : phrase.plan,
            false,
            current.signal,
            who(),
            singerSource(who()),
            "studio",
          );
          current.signal.throwIfAborted();
          pair.push(result);
        }
        matched = matchPair(pair);
        takes = pair;
        if (resonance) {
          const model = new VoiceModel(PRESETS[who()], 48000);
          try {
            traces = pair.map((take) =>
              take.frames.map((_, j) => tractAt(model, take, j / 100)),
            );
          } finally {
            model.dispose();
          }
          let delta = -1;
          p.notes.forEach((_, i) => {
            const j = Math.round(mid(i) * 100);
            const a = traces[0][j],
              b = traces[1][j];
            if (a && b && Math.abs(a.f1 - b.f1) > delta) {
              focus = i;
              delta = Math.abs(a.f1 - b.f1);
            }
          });
          get("target").textContent = "F1 차이 최대 · ‘" + focusWord() + "’";
          get("only").textContent = "‘" + focusWord() + "’ 모음 듣기";
          const at = Math.round(mid(focus) * 100);
          for (const [i, key] of styles.entries())
            get(key + "-data").textContent =
              "‘" + focusWord() + "’ F1 " + (traces[i][at]?.f1 ?? "—") + " Hz";
          const details = p.notes.map((n, i) => {
            const j = Math.round(mid(i) * 100);
            const a = traces[0][j],
              b = traces[1][j];
            if (!a || !b) return "";
            return (
              lines[n.line].replaceAll(" ", "")[n.syllable] +
              " " +
              a.f1 +
              " → " +
              b.f1
            );
          });
          get("explain").textContent =
            "모음 중앙의 F1 (Hz)　" + details.filter(Boolean).join("　·　");
        } else {
          const stats = pair.map((t) => measureHigh(t, p));
          for (const [i, s] of stats.entries())
            get(styles[i] + "-data").textContent =
              "음이 튄 시간 " + s.deviating + " ms";
          const b = stats[1];
          get("explain").textContent =
            "‘" +
            phrases[index].syllable +
            "’에서 최고 폐 압력은 숙련자 " +
            stats[0].pressure.toFixed(1) +
            ", 초보자 " +
            b.pressure.toFixed(1) +
            " cmH₂O입니다. " +
            (b.deviating
              ? "초보자 조건에서 빠른 진동이 우세해지며 약 " +
                Math.round(b.peak) +
                " Hz까지 올라갑니다."
              : "이 조건에서는 뚜렷한 음의 전환이 없습니다.") +
            " 그래프를 눌러 같은 시점을 비교하세요.";
        }
        seek.disabled = false;
        save.href = speechUrl({
          ...takes[0],
          samples: build([0, 1], false).samples,
        });
        save.download =
          "CHIMERA-애국가-" +
          who() +
          "-" +
          phrases[index].words +
          (resonance ? "-공명.wav" : "-숙련자-초보자.wav");
        save.hidden = false;
      }
      const { samples, rate, from, size, gap } = build(order, only);
      const buffer = ctx.createBuffer(1, samples.length, rate);
      buffer.copyToChannel(samples, 0);
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      node.connect(ctx.destination);
      source = node;
      job = undefined;
      let prior = -1,
        then = ctx.currentTime;
      node.onended = () => {
        stop();
        selected = order.at(-1)!;
        time = resonance ? mid(focus) : measureHigh(takes[selected], p).center;
        status.textContent = resonance
          ? "재생 완료 · ‘" +
            focusWord() +
            "’에서 멈췄습니다. 아래에서 두 단면을 바꿔 보세요."
          : "재생 완료 · 마지막 발성의 고음에서 멈췄습니다.";
        render();
      };
      origin = ctx.currentTime;
      node.start(origin);
      const tick = () => {
        if (source !== node) return;
        const i = Math.min(
          samples.length - 1,
          Math.floor(Math.max(0, ctx.currentTime - origin) * rate),
        );
        const pass = Math.floor(i / (size + gap));
        const offset = i - pass * (size + gap);
        if (prior !== pass) {
          prior = pass;
          selected = order[pass];
          stage.resetTrails();
          status.textContent =
            label(selected) +
            " · " +
            (only
              ? resonance
                ? focusWord()
                : "고음만"
              : phrases[index].words) +
            " 재생 중";
        }
        time = (from + Math.min(offset, size - 1)) / rate;
        render(Math.min(0.08, ctx.currentTime - then));
        then = ctx.currentTime;
        raf = requestAnimationFrame(tick);
      };
      tick();
    } catch (e) {
      if (current.signal.aborted) return;
      stop();
      status.textContent =
        e instanceof Error ? e.message : "소리를 만들 수 없습니다.";
    }
  }
  button("stop").onclick = () => {
    stop();
    status.textContent = "멈췄습니다. 듣기를 누르면 처음부터 재생합니다.";
  };
  button("play").onclick = () => play([0, 1]);
  button("only").onclick = () => play([0, 1], true);
  styles.forEach((key, i) => (button(key).onclick = () => play([i])));
  function jump(at: number) {
    if (!takes.length) return;
    stop();
    time = Math.max(0, Math.min(duration(p), at));
    stage.resetTrails();
    status.textContent = "선택한 시점 · " + time.toFixed(2) + "초";
    render();
  }
  ["fixed", "auto"].forEach(
    (k, i) =>
      (button(k).onclick = () => {
        selected = i;
        jump(time);
      }),
  );
  seek.oninput = () => jump(seek.valueAsNumber);
  canvas.onclick = (e) =>
    jump(((e.offsetX - 8) / (canvas.clientWidth - 16)) * duration(p));
  new ResizeObserver(() => {
    if (open && !source) render();
  }).observe(canvas);
  return { show, leave };
}
