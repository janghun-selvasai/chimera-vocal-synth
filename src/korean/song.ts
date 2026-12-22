import { setupCompare } from "./singCompare.ts";
import { performancePlan, type Expression } from "./performance.ts";
import { singerSource, type Singer } from "./highNotes.ts";
import { NEUTRAL } from "../wasm/engine.ts";
import type { BodyName } from "../worklet/protocol.ts";
import { PRESETS } from "../ui/body.ts";
import { MouthStage } from "./poseGuide.ts";
import { playbackAt, synthesize, type Utterance } from "./synthesize.ts";
import { speechUrl } from "./speechAudio.ts";
import { lines, beat, intro, lineStart, anthemScore } from "./anthem.ts";

const get = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById("song-" + id) as T;
const clock = (t: number) =>
  Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const pitchName = (n: number) =>
  ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"][n % 12] +
  (Math.floor(n / 12) - 1);

export function setupSong() {
  const stage = new MouthStage(get<HTMLCanvasElement>("head"));
  const score = get<HTMLCanvasElement>("notes");
  const voice = get<HTMLSelectElement>("voice");
  const who = () => voice.value as BodyName;
  const vibrato = get<HTMLInputElement>("vibrato");
  const seek = get<HTMLInputElement>("seek");
  const play = get<HTMLButtonElement>("play");
  const save = get<HTMLAnchorElement>("save");
  const status = get("status");
  const panel = document.getElementById("song-panel")!;
  const text = lines.map((s) => s.replaceAll(" ", ""));
  const rows = lines.map((s, i) => {
    const button = document.createElement("button");
    button.setAttribute("aria-label", s + " 부르기");
    const label = document.createElement("small");
    label.textContent = ["1절", "1절", "후렴", "후렴"][i];
    button.append(label);
    const words = document.createElement("span");
    for (const c of s) {
      if (c === " ") words.append(" ");
      else {
        const char = document.createElement("span");
        char.textContent = c;
        words.append(char);
      }
    }
    button.append(words);
    button.onclick = () => {
      jump(i === 0 ? 0 : lineStart(i) - 0.22);
      if (!playing) void start();
    };
    get("lines").append(button);
    return button;
  });
  let music = anthemScore(who(), vibrato.checked);
  let ctx: AudioContext | undefined;
  const tune = get<HTMLSelectElement>("tune"),
    expression = get<HTMLSelectElement>("expression");
  const style = get<HTMLSelectElement>("style");
  const singer = () => style.value as Singer | "original";
  const comparison = setupCompare(
    stage,
    who,
    () => music,
    () => (ctx ??= new AudioContext()),
  );
  const query = new URLSearchParams(location.search);
  let resonance = query.get("resonance") === "1";
  let comparing = resonance || query.get("high") === "1";
  const hint = get("hint").textContent;
  const queued = new Set<AudioBufferSourceNode>();
  let take: Utterance | undefined, pending: AbortController | undefined;
  let playing = false,
    available = 0,
    scheduled = 0;
  let position = 0,
    origin = 0,
    raf = 0,
    last = 0,
    row = 0;
  const duration = () =>
    take ? take.samples.length / take.rate : music.plan.end + 0.16;
  function drawNotes() {
    const { width: w, height: h } = score.getBoundingClientRect();
    if (!w || !h) return;
    const scale = window.devicePixelRatio || 1;
    if (
      score.width !== Math.round(w * scale) ||
      score.height !== Math.round(h * scale)
    ) {
      score.width = Math.round(w * scale);
      score.height = Math.round(h * scale);
    }
    const g = score.getContext("2d")!;
    g.setTransform(scale, 0, 0, scale, 0, 0);
    g.clearRect(0, 0, w, h);
    const t = lineStart(row);
    const x = (time: number) => ((time - t) * w) / (beat * 16);
    const extra = singer() === "original" ? 0 : 10;
    const y = (midi: number) =>
      12 +
      ((74 + extra - (who() === "male" ? 12 : 0) - midi) * (h - 49)) /
        (15 + extra);
    g.font = "12px system-ui";
    g.textAlign = "center";
    for (let i = 0; i <= 16; i++) {
      g.fillStyle = i % 4 ? "#162731" : "#39505b";
      g.fillRect((i * w) / 16, 0, 1, h - 23);
    }
    for (const e of music.events) {
      if (e.line !== row) continue;
      const active = position >= e.start && position < e.end;
      g.fillStyle = active ? "#8ffbda" : "#408e86";
      const left = x(e.start),
        right = x(e.end);
      g.fillRect(left + 1, y(e.midi) - 3, right - left - 2, 6);
      g.fillStyle = active ? "#8ffbda" : "#e2edf1";
      g.fillText(text[row][e.syllable], (left + right) / 2, h - 6);
    }
    if (take) {
      g.beginPath();
      g.strokeStyle = "#ffb67c";
      g.lineWidth = 1.6;
      let path = false;
      for (
        let j = Math.round(t * 100);
        j < Math.round((t + 16 * beat) * 100);
        j++
      ) {
        const f = take.frames[j]?.t;
        if (!f || f.voicing < 0.35 || !f.f0) {
          path = false;
          continue;
        }
        const py = y(69 + 12 * Math.log2(f.f0 / 440));
        if (py < 0 || py > h - 23) {
          path = false;
          continue;
        }
        if (path) g.lineTo(x(j / 100), py);
        else g.moveTo(x(j / 100), py);
        path = true;
      }
      g.stroke();
    }
    g.fillStyle = "#fff";
    g.fillRect(Math.min(w - 2, Math.max(0, x(position))), 0, 1.6, h);
  }
  function render(dt = 0) {
    if (comparing) return;
    row = Math.min(
      3,
      Math.max(0, Math.floor((position - intro + 0.22) / (16 * beat))),
    );
    const notes = music.events.filter((e) => e.line === row);
    const note = notes.find((e) => position < e.end);
    const frame =
      take && position * take.rate <= available
        ? playbackAt(take, position)
        : undefined;
    const t = frame?.telemetry.t;
    stage.draw(frame?.pose ?? NEUTRAL, dt, undefined, frame?.telemetry ?? null);
    const ended = position >= duration();
    const ready = note && position < note.start;
    const selected = ended ? undefined : note;
    for (const [i, line] of rows.entries()) {
      line.setAttribute("aria-pressed", String(i === row && !ended));
      line
        .querySelectorAll("span span")
        .forEach((node, k) =>
          node.classList.toggle("sung", i === row && k === selected?.syllable),
        );
    }
    const seg = take?.segments.find(
      (s) => position >= s.start && position < s.end,
    );
    const inhale = t && t.pLung < -0.05;
    const peaks =
      frame && seg?.kind === "vowel" && t && t.voicing > 0.35
        ? stage.formantsAt(frame.pose)
        : undefined;
    get("res").textContent = peaks?.[1]
      ? "F1 " +
        Math.round(peaks[0]) +
        " · F2 " +
        Math.round(peaks[1]) +
        " Hz · 폐 압력 " +
        t!.pLung.toFixed(1) +
        " cmH₂O"
      : t
        ? "폐 압력 " + t.pLung.toFixed(1) + " cmH₂O"
        : "";
    get("phase").textContent = inhale
      ? "들숨"
      : ended
        ? "완료"
        : !frame
          ? "악보 미리보기"
          : seg
            ? " /" + (seg.displayIpa ?? seg.ipa) + "/ "
            : ready
              ? "발성 준비"
              : "쉼";
    get("syllable").textContent = selected ? text[row][selected.syllable] : "·";
    get("note").textContent = selected
      ? pitchName(selected.midi) + " · 목표 " + Math.round(selected.hz) + " Hz"
      : ended
        ? "노래 끝"
        : "한 박 쉬기";
    get("flow").textContent = t
      ? "성대 " +
        (t.voicing > 0.35 ? Math.round(t.f0) + " Hz" : "—") +
        " · 입술 기류 " +
        t.flow.at(-1)!.toFixed(1) +
        " cm³/s"
      : "합성하면 성대 진동과 기류가 표시됩니다.";
    get("bar").textContent = row * 4 + 1 + "–" + (row * 4 + 4) + "마디";
    get("time").textContent = clock(position) + " / " + clock(duration());
    seek.max = String(duration());
    seek.value = String(position);
    drawNotes();
  }
  function stop() {
    playing = false;
    cancelAnimationFrame(raf);
    if (ctx && queued.size)
      position = Math.min(
        scheduled / 48000,
        Math.max(position, ctx.currentTime - origin),
      );
    for (const node of queued) {
      node.onended = null;
      node.stop();
      node.disconnect();
    }
    queued.clear();
    play.textContent =
      position >= duration()
        ? "다시 듣기"
        : position > 0
          ? "계속 듣기"
          : "노래 시작";
  }
  function cancelRender() {
    if (!pending) return;
    pending.abort();
    pending = undefined;
    take = undefined;
    available = 0;
  }
  function jump(to: number) {
    const resume = playing;
    stop();
    position = Math.max(0, Math.min(duration(), to));
    stage.resetTrails();
    if (resume && position < duration()) void start();
    else stop();
    render();
  }
  function tick() {
    if (!ctx || !playing || !queued.size) return;
    position = Math.min(
      scheduled / 48000,
      Math.max(position, ctx.currentTime - origin),
    );
    render(Math.min(0.08, Math.max(0, position - last)));
    last = position;
    raf = requestAnimationFrame(tick);
  }
  // Queue contiguous PCM on one AudioContext clock. Never play the unwritten
  // tail. If rendering falls behind, wait for fresh samples before resuming.
  function schedule() {
    if (!playing || !ctx || !take) return;
    const rate = take.rate;
    const first = !queued.size;
    const complete = available === take.samples.length;
    const count = available - scheduled;
    if (count <= 0 || (!complete && count < (first ? 1.6 : 0.5) * rate)) return;
    const buffer = ctx.createBuffer(1, count, rate);
    buffer.copyToChannel(take.samples.subarray(scheduled, available), 0);
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(ctx.destination);
    if (first) {
      origin = ctx.currentTime + 0.03 - scheduled / rate;
      play.textContent = "일시정지";
    }
    const at = origin + scheduled / rate;
    node.start(at);
    scheduled = available;
    queued.add(node);
    node.onended = () => {
      node.disconnect();
      queued.delete(node);
      if (queued.size || !playing) return;
      cancelAnimationFrame(raf);
      position = scheduled / rate;
      if (position >= duration()) {
        stop();
        status.textContent = "재생 완료";
      } else {
        status.textContent = "다음 구간 합성 중…";
        schedule();
      }
      render();
    };
    if (first) tick();
    if (complete)
      status.textContent = "노래 중 · 가사를 눌러 이동할 수 있어요.";
  }
  async function start() {
    if (position >= duration() - 0.00001) position = 0;
    playing = true;
    last = position;
    scheduled = Math.round(position * 48000);
    play.textContent = "취소";
    status.textContent = "성도와 노래를 합성하고 있어요.";
    try {
      ctx ??= new AudioContext();
      await ctx.resume();
      if (!playing) return;
      if (take) schedule();
      if (pending || take) return;
      const job = new AbortController();
      pending = job;
      const mode = singer();
      const result = await synthesize(
        performancePlan(
          music,
          who(),
          mode,
          tune.value === "auto",
          expression.value as Expression,
        ),
        false,
        job.signal,
        who(),
        singerSource(who(), mode),
        "studio",
        undefined,
        (partial, ready) => {
          take = partial;
          available = ready;
          if (playing) {
            const percent = Math.floor((100 * ready) / partial.samples.length);
            const msg =
              (queued.size ? "노래 중 · " : "") + "합성 " + percent + "%";
            if (status.textContent !== msg) status.textContent = msg;
            schedule();
          }
        },
      );
      job.signal.throwIfAborted();
      take = result;
      available = result.samples.length;
      pending = undefined;
      save.href = speechUrl(result);
      save.download =
        "CHIMERA-애국가-" +
        who() +
        (mode === "original" ? "" : "-" + mode) +
        "-" +
        tune.value +
        "-" +
        expression.value +
        ".wav";
      save.hidden = false;
      schedule();
      render();
      if (playing)
        status.textContent = "노래 중 · 가사를 눌러 이동할 수 있어요.";
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      stop();
      cancelRender();
      status.textContent =
        e instanceof Error ? e.message : "노래를 시작하지 못했습니다.";
    }
  }
  play.onclick = () => {
    if (!playing) {
      void start();
      return;
    }
    const cancel = !queued.size;
    stop();
    if (cancel) cancelRender();
    render();
    status.textContent = cancel ? "합성을 취소했습니다." : "일시정지";
  };
  get("reset").onclick = () => {
    stop();
    cancelRender();
    jump(0);
    status.textContent = "가사를 누르면 그 줄부터 부릅니다.";
  };
  seek.oninput = () => jump(Number(seek.value));
  score.onclick = (e) => {
    const box = score.getBoundingClientRect();
    jump(lineStart(row) + (16 * beat * (e.clientX - box.left)) / box.width);
  };
  function show() {
    stage.setBody(PRESETS[who()]);
    stage.resetTrails();
    get("whole").setAttribute("aria-pressed", String(!comparing));
    get("compare").setAttribute(
      "aria-pressed",
      String(comparing && !resonance),
    );
    get("resonance").setAttribute("aria-pressed", String(resonance));
    get("full").hidden = get("score").hidden = comparing;
    document.getElementById("high-panel")!.hidden = document.getElementById(
      "high-result",
    )!.hidden = !comparing;
    get("hint").textContent =
      singer() === "original"
        ? hint
        : "‘하느님이’의 하, ‘삼천리’의 천, ‘대한 사람’의 대에서 악보와 실제 진동수를 비교하세요. 두 발성은 고음의 호흡만 다르게 설정한 예시입니다.";
    if (comparing) comparison.show(resonance);
    else {
      get("hint").textContent +=
        " " +
        (expression.value === "plain"
          ? "들숨을 생략하고 악보대로 부릅니다."
          : expression.value === "lyric"
            ? "줄 사이에 숨을 마시고 ‘우리나라’와 ‘무궁화’를 살려 부릅니다."
            : "‘만세’와 ‘보전하세’의 첫 음절을 더 힘주어 부릅니다.") +
        " F1과 F2는 모음을 낼 때 성도의 첫 두 공명 주파수입니다.";
      render();
    }
  }
  function reset() {
    stop();
    cancelRender();
    if (!save.hidden) URL.revokeObjectURL(save.href);
    save.removeAttribute("href");
    save.hidden = true;
    if (position >= duration()) position = 0;
    take = undefined;
    available = 0;
    music = anthemScore(who(), vibrato.checked);
    status.textContent = "현재 위치부터 새 설정으로 부릅니다.";
    stop();
    show();
  }
  function switchView(next: boolean, tract = false) {
    if (comparing === next && resonance === tract) return;
    resonance = tract;
    stop();
    cancelRender();
    comparison.leave();
    comparing = next;
    status.textContent = "가사를 누르면 그 줄부터 부릅니다.";
    show();
  }
  get("whole").onclick = () => switchView(false);
  get("compare").onclick = () => switchView(true);
  get("resonance").onclick = () => switchView(true, true);
  tune.onchange = expression.onchange = reset;
  style.onchange = reset;
  voice.onchange = reset;
  vibrato.onchange = reset;
  window.addEventListener("resize", () => {
    if (!panel.hidden && !playing) render();
  });
  return {
    show,
    leave() {
      comparison.leave();
      stop();
      cancelRender();
      status.textContent = "가사를 누르면 그 줄부터 부릅니다.";
    },
  };
}
