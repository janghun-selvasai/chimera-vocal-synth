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
) {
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
  const left = x(p.high.start - p.start),
    right = x(p.highEnd - p.start);
  c.fillStyle = "#203943";
  c.fillRect(left, 27, right - left, 178);
  c.font = "12px system-ui";
  c.textAlign = "left";
  c.fillStyle = "#d5e2e8";
  c.fillText("성대 진동수", 8, 16);
  c.fillText("폐 압력", 8, 145);
  c.textAlign = "right";
  c.fillText("목표 " + Math.round(p.high.hz) + " Hz", w - 8, 16);
  c.fillText("0 – 8 cmH₂O", w - 8, 145);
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
        if (pitch && (!t.f0 || t.voicing < 0.35)) {
          connected = false;
          return;
        }
        const ordinate = pitch ? y(t.f0) : 205 - 7 * t.pLung;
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
  let open = false;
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
      ? names[styles[selected]] + " · " + time.toFixed(2) + "초"
      : "고음 비교";
    styles.forEach((key, i) =>
      button(key).setAttribute(
        "aria-pressed",
        String(!!frame && i === selected),
      ),
    );
    seek.value = String(time);
    draw(canvas, p, takes, time);
    const values = get("read");
    if (!takes.length) values.replaceChildren();
    for (const [i, take] of takes.entries()) {
      const f = take.frames[Math.round(time * 100)]?.t;
      if (!f) continue;
      const span =
        (values.children[i] as HTMLElement) ?? document.createElement("span");
      span.style.color = ink[i];
      span.textContent =
        names[styles[i]] +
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
    matched = [];
    if (!save.hidden) URL.revokeObjectURL(save.href);
    save.hidden = true;
    save.removeAttribute("href");
  }
  // Splice only on playback. Retain the local time map for the vocal tract.
  function build(order: number[], only: boolean) {
    const rate = takes[0].rate;
    const from = only ? Math.round((p.high.start - p.start) * rate) : 0;
    const to = only
      ? Math.round((p.highEnd - p.start) * rate)
      : matched[0].length;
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
  function show() {
    leave();
    open = true;
    stage.resetTrails();
    p = rehearsal(music(), index, "trained");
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
    get("explain").textContent =
      "합성 후 그래프를 눌러 두 조건의 같은 시점에서 성대 진동수와 폐 압력을 확인하세요.";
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
          const phrase = rehearsal(music(), index, key);
          status.textContent =
            names[key] + "의 ‘" + phrases[index].words + "’ 합성 중…";
          const result = await synthesize(
            phrase.plan,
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
          "-숙련자-초보자.wav";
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
        time = measureHigh(takes[selected], p).center;
        status.textContent = "재생 완료 · 마지막 발성의 고음에서 멈췄습니다.";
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
            names[styles[selected]] +
            " · " +
            (only ? "고음만" : phrases[index].words) +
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
  seek.oninput = () => jump(seek.valueAsNumber);
  canvas.onclick = (e) =>
    jump(((e.offsetX - 8) / (canvas.clientWidth - 16)) * duration(p));
  new ResizeObserver(() => {
    if (open && !source) render();
  }).observe(canvas);
  return { show, leave };
}
