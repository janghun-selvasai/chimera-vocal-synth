import { colors, isColor, colorPlan, colorTension } from "./voiceColor.ts";
import type { BodyName } from "../worklet/protocol.ts";
import { call } from "../wasm/chimera.ts";
import type { Plan } from "../wasm/engine.ts";
import { anthemScore } from "./anthem.ts";
import {
  pressurePlan,
  inspectBreak,
  holds,
  type BreakAnalysis,
} from "./breakLesson.ts";
import {
  sweep,
  section,
  trace,
  spectrum,
  growth,
  overview,
} from "./foldScope.ts";
import {
  breathStart,
  checkpoints,
  compareWindows,
  foldLesson,
  inspectLesson,
  registerShape,
  type Inspection,
} from "./foldLesson.ts";
import { speechUrl } from "./speechAudio.ts";
import { synthesize, validateInput, type Utterance } from "./synthesize.ts";

const get = <T extends HTMLElement = HTMLElement>(name: string) =>
  document.getElementById("fold-" + name) as T;
const input = (name: string) => get<HTMLInputElement>(name);
const button = (name: string) => get<HTMLButtonElement>(name);
const params = ["r", "p", "n", "m", "k", "c"];
const value = (name: string) => input(name).valueAsNumber;

export function setupFolds() {
  const seek = input("seek"),
    slow = button("slow"),
    pause = button("pause"),
    save = get<HTMLAnchorElement>("save");
  const mode = get<HTMLSelectElement>("mode"),
    voice = get<HTMLSelectElement>("voice");
  const view = get<HTMLCanvasElement>("view"),
    scope = get<HTMLCanvasElement>("z");
  const color = () => (isColor(mode.value) ? mode.value : undefined);
  const guided = () => mode.value === "transition" || !!color();
  const free = () => mode.value === "break";
  const sustained = () => guided() || free() || mode.value === "level";
  const plot = get<HTMLCanvasElement>("sweep");
  const sampleStops = ["in", "out"].map(button);
  let measured: BreakAnalysis | undefined;
  const chart = get<HTMLCanvasElement>("overview");
  const stops = ["before", "middle", "after"].map(button);
  let analysis: Inspection | undefined;
  let clip: ReturnType<typeof compareWindows>;
  let comparing = false;
  let changing = true;
  const status = get("status");
  let context: AudioContext | undefined,
    source: AudioBufferSourceNode | undefined;
  let task: AbortController | undefined,
    url = "",
    raf = 0,
    origin = 0;
  let pair = true,
    take: Utterance | undefined,
    position = 0,
    inspecting = false;
  const cache = new Map<boolean, Utterance>();
  const duration = () => (take ? take.samples.length / take.rate : 0);
  const windowStart = () =>
    Math.max(0, Math.min(duration() - 0.032, position - 0.016));

  function reportBreak() {
    get("count").textContent = measured ? measured.events.length + "회" : "—";
    get("break-info").textContent = !measured
      ? "듣기를 누르면 전환 지점을 찾습니다."
      : !measured.events.length
        ? changing
          ? "뚜렷한 전환이 없습니다. 최대 압력을 7.2로 맞춰 보세요."
          : "느린 진동만 허용한 조건입니다. 두 진동 듣기와 비교하세요."
        : "전환 전후의 진동수와 전환 순간의 폐 압력입니다.";
    for (const name of ["up", "down"] as const) {
      const e = measured?.[name],
        b = button(name);
      b.disabled = !e;
      b.textContent = name === "up" ? "↗ 올라갈 때" : "↘ 내려올 때";
      if (!e) continue;
      const label = document.createElement("b");
      label.textContent = Math.round(e.from) + " → " + Math.round(e.to) + " Hz";
      b.append(label, e.pressure.toFixed(2) + " cmH₂O");
    }
    sampleStops.forEach((b, i) => {
      const frame = measured?.frames[Math.round(holds[i] * 100)];
      b.disabled = !frame;
      b.textContent = i ? "② 내리는 길" : "① 올리는 길";
      const label = document.createElement("b");
      label.textContent = frame?.hz ? Math.round(frame.hz) + " Hz" : "—";
      b.append(label);
    });
    button("listen").disabled = !clip;
  }
  function report() {
    if (free()) reportBreak();
    const tone = color();
    if (tone) {
      const summary = get("change");
      summary.textContent = "① 유지 → ② 변화 → ③ 복귀";
      if (take && analysis) {
        const result = take;
        const frames = analysis.series;
        const read = (at: number) => {
          const j = Math.round(at * 100);
          const region = frames.slice(j - 10, j + 10);
          const hz = region.map((f) => f.hz).filter(Boolean);
          if (!hz.length) return "진동 없음";
          if (tone === "vibrato")
            return (
              Math.round(Math.min(...hz)) +
              "–" +
              Math.round(Math.max(...hz)) +
              " Hz"
            );
          if (tone === "nasal")
            return result.frames[j].t.velumPort.toFixed(2) + " cm²";
          if (tone === "airy") {
            let flow = 0;
            for (let i = (j - 10) * 480 + 3; i < (j + 10) * 480; i += 4)
              flow += result.foldTrace![i];
            return Math.round(flow / 2400) + " cm³/s";
          }
          return (
            Math.round(region.reduce((a, b) => a + b.contact, 0) * 5) + "%"
          );
        };
        summary.textContent =
          (tone === "nasal"
            ? "비강 연결 면적"
            : tone === "vibrato"
              ? "진동수 범위"
              : tone === "airy"
                ? "평균 성문 기류"
                : "평균 접촉 비율") +
          "　" +
          checkpoints.map(read).join(" → ");
      }
    }
    button("peak").disabled = analysis?.peak === undefined;
    button("touch").disabled = analysis?.touch === undefined;
    button("match").disabled = !clip;
    const peak = analysis?.peak;
    get("inset").hidden = peak === undefined;
    if (peak !== undefined)
      growth(
        get<HTMLCanvasElement>("growth"),
        take!.foldTrace!,
        peak,
        analysis?.touch,
      );
    get("delay").textContent =
      peak === undefined
        ? "—"
        : Math.round(1000 * (peak - breathStart)) + " ms";
    get("onset").textContent = !analysis
      ? "듣기를 누르면 첫 진동을 찾습니다."
      : peak === undefined
        ? "규칙적인 진동을 찾지 못했습니다. 압력을 확인하세요."
        : "첫 떨림 때 폐 압력 약 " +
          analysis.series[Math.round(peak * 100)].pressure.toFixed(1) +
          " cmH₂O · " +
          (analysis.touch === undefined
            ? "이후 접촉 없음"
            : "약 " +
              ((analysis.touch - peak) * 1000).toFixed(1) +
              " ms 뒤 첫 접촉");
    stops.forEach((b, i) => {
      const frame = analysis?.series[Math.round(checkpoints[i] * 100)];
      b.disabled = !frame;
      b.textContent = (
        tone
          ? ["① 기준", changing ? "② 변화" : "② 유지", "③ 복귀"]
          : changing
            ? ["① 진성 쪽", "② 가성 쪽", "③ 복귀"]
            : ["① 앞", "② 중간", "③ 뒤"]
      )[i];
      const reading = document.createElement("b");
      reading.textContent = frame?.hz
        ? Math.round(frame.contact * 100) + "%"
        : "—";
      b.appendChild(reading);
    });
    button("old").setAttribute("aria-pressed", String(!!take && !changing));
    button("new").setAttribute("aria-pressed", String(!!take && changing));
  }
  function draw(time = position, start = windowStart()) {
    const t = take?.frames[Math.round(time * 100)]?.t;
    if (guided()) {
      overview(chart, analysis, time, duration(), color() === "vibrato");
      const frame = analysis?.series[Math.round(time * 100)];
      get("now").textContent = frame
        ? frame.pressure.toFixed(1) +
          " cmH₂O　·　접촉 " +
          Math.round(frame.contact * 100) +
          "%"
        : "";
      stops.forEach((b, i) =>
        b.setAttribute(
          "aria-current",
          String(!!take && Math.abs(time - checkpoints[i]) <= 0.125),
        ),
      );
    }
    if (free()) {
      sweep(plot, measured, time, duration());
      const frame = measured?.frames[Math.round(time * 100)];
      get("current").textContent = frame
        ? "폐 압력 " + frame.pressure.toFixed(2) + " cmH₂O"
        : "";
      get("portion").textContent = frame?.hz
        ? "빠른 진동 " + Math.round(frame.share * 100) + "%"
        : "";
      sampleStops.forEach((b, i) =>
        b.setAttribute(
          "aria-current",
          String(!!take && Math.abs(time - holds[i]) <= 0.125),
        ),
      );
    }
    const data = take?.foldTrace;
    const i = Math.max(
      0,
      Math.min((data?.length ?? 4) - 4, 4 * Math.round(time * 12000)),
    );
    const area = data?.[i + 2] ?? 0,
      flow = data?.[i + 3] ?? 0;
    const gap = area / 0.15;
    section(
      view,
      pair,
      pair ? (data?.[i] ?? 0) : gap,
      pair ? (data?.[i + 1] ?? 0) : gap,
      flow,
    );
    trace(scope, take, pair, start, time);
    spectrum(get<HTMLCanvasElement>("spectrum"), take, start);
    get("anatomy").textContent = t
      ? "성도 길이 " +
        (t.phLen + t.orLen).toFixed(1) +
        " cm　·　코로 통하는 면적 " +
        t.velumPort.toFixed(2) +
        " cm²"
      : "성도 길이 —　·　코로 통하는 면적 —";
    get("area").textContent = take ? area.toFixed(3) + " cm²" : "—";
    get("flow").textContent = take ? Math.round(flow) + " cm³/s" : "—";
    get("hz").textContent =
      t && t.voicing > 0.2 && t.f0 > 0 ? Math.round(t.f0) + " Hz" : "—";
    get("time").textContent =
      time.toFixed(3) + " / " + duration().toFixed(2) + " s";
    seek.value = String(time);
  }
  function playhead() {
    const elapsed = Math.max(0, context!.currentTime - origin);
    return comparing && clip ? clip.at(elapsed) : Math.min(duration(), elapsed);
  }
  function stop() {
    if (source && context) {
      position = playhead();
      source.onended = null;
      source.stop();
      source.disconnect();
      source = undefined;
    }
    comparing = false;
    cancelAnimationFrame(raf);
    inspecting = false;
    slow.textContent = "1/100 속도로 보기";
    pause.textContent = "계속 듣기";
  }
  function cancel() {
    task?.abort();
    task = undefined;
    stop();
    if (url) URL.revokeObjectURL(url);
    url = "";
    save.hidden = true;
    save.removeAttribute("href");
    pause.disabled = slow.disabled = seek.disabled = true;
    take = undefined;
    measured = undefined;
    clip = analysis = undefined;
    report();
    position = 0;
  }
  function labels() {
    for (const name of params) {
      const v = value(name);
      get(name + "-value").textContent =
        name === "r"
          ? v + " ms"
          : name === "p"
            ? v.toFixed(1) + " cmH₂O"
            : name === "n"
              ? v === 0
                ? "자동"
                : Math.round(v * 100) + "% 보조"
              : name === "c"
                ? v === 0
                  ? "기본"
                  : v < 0
                    ? "약하게 " + Math.round(-100 * v) + "%"
                    : "강하게 " + Math.round(100 * v) + "%"
                : v.toFixed(2) + "배";
    }
    input("n").closest("label")!.hidden = color() === "nasal";
    get("words").hidden = sustained() || mode.value === "anthem";
    for (const name of ["tour", "attack", "findings", "explain"])
      get(name).hidden = !guided();
    get("guide").hidden = guided() || free();
    for (const id of ["free", "breaks", "break-guide"])
      get(id).hidden = !free();
    get("p-label").textContent = free() ? "최대 폐 압력" : "폐 압력";
    get("controls").textContent = free() ? "성대 조건" : "2질량 모델 전용";
    const tone = color();
    get("color").hidden = get("observe").hidden = !tone;
    get("speed-wrap").hidden = tone !== "vibrato";
    get("explain").hidden = !guided() || !!tone;
    if (tone) {
      const [title, explain, slider, note] = colors[tone];
      get("heading").textContent = title;
      get("intro").textContent = explain;
      get("color-note").textContent = note;
      get("amount-name").textContent = slider;
      get("amount-value").textContent =
        tone === "vibrato"
          ? Math.round(value("amount") * 0.4) + " 센트"
          : value("amount") + "%";
      get("speed-value").textContent = value("speed") + " Hz";
      button("old").textContent = "기준 듣기";
      button("new").textContent = "변화 듣기";
      get("model").textContent = "2질량 모델";
      return;
    }
    if (free()) {
      get("heading").textContent = "압력과 음높이";
      button("old").textContent = "한 진동 듣기";
      button("new").textContent = "두 진동 듣기";
      get("intro").textContent =
        "‘아’ 한 음을 유지하며 숨만 바꿉니다. 느린 진동과 빠른 진동이 경쟁할 때 음이 뒤집히는 순간을 찾아보세요.";
      get("model").textContent = "자유 진동";
      return;
    }
    get("heading").textContent = guided()
      ? "성대 접촉과 숨의 변화"
      : "성대 단면";
    button("old").textContent = guided() ? "진성 유지 듣기" : "기존 듣기";
    button("new").textContent = guided() ? "전환 듣기" : "2질량 듣기";
    get("intro").textContent = guided()
      ? "‘아’의 음을 올리고, 같은 높이에서 성대 접촉을 풀었다가 다시 모읍니다."
      : "같은 발성을 두 가지 성대 모델로 들어 보세요.";
    get("model").textContent = guided() ? "2질량 모델" : "모델 선택";
  }
  function changed() {
    cancel();
    cache.clear();
    labels();
    draw();
    status.textContent = "설정이 바뀌었습니다. 듣기를 눌러 다시 합성하세요.";
  }
  function play(at: number, match = false) {
    if (!take || !context) return;
    stop();
    comparing = match;
    const samples = match && clip ? clip.samples : take.samples;
    const audio = context.createBuffer(1, samples.length, take.rate);
    audio.copyToChannel(samples, 0);
    source = context.createBufferSource();
    source.buffer = audio;
    source.connect(context.destination);
    position = match || at >= audio.duration - 0.005 ? 0 : at;
    origin = context.currentTime - position;
    source.onended = () => {
      stop();
      // Park inside a vowel so the last observed cycles can be inspected.
      position = match ? (free() ? holds : checkpoints)[1] : bestPosition();
      draw();
      pause.textContent = "다시 듣기";
      status.textContent = free()
        ? "재생 완료 · ①과 ② 또는 전환 지점을 눌러 살펴보세요."
        : guided()
          ? "재생 완료 · 첫 떨림이나 ① ② ③을 눌러 진동을 비교하세요."
          : "재생 완료 · 모음의 진동을 확대하거나 원하는 위치로 이동하세요.";
    };
    source.start(0, position);
    pause.textContent = "일시정지";
    status.textContent = match
      ? "① → ② 두 번 반복 · 음량을 맞춘 짧은 구간입니다."
      : value("p") === 0
        ? "폐 압력 0 · 성대 진동은 멈추고 입을 움직이는 약한 소리만 남을 수 있습니다."
        : "슬라이더로 이동하거나 1/100 속도로 진동을 살펴보세요.";
    function tick() {
      if (!context || !source) return;
      position = playhead();
      draw();
      raf = requestAnimationFrame(tick);
    }
    tick();
  }
  function bestPosition() {
    if (free()) return holds[1];
    if (guided()) return checkpoints[1];
    const frame = take?.frames.find(({ t }) => t.voicing > 0.85 && t.f0 > 0);
    return Math.min(duration(), (frame?.t.clock ?? 0.3) + 0.035);
  }
  async function run(variant: boolean, preview = false) {
    cancel();
    if (!preview && window.matchMedia("(max-width: 780px)").matches)
      get("scope").scrollIntoView({ block: "start" });
    const job = new AbortController();
    task = job;
    changing = variant;
    report();
    pair = free() || guided() || variant;
    get("model").textContent = free()
      ? variant
        ? "두 진동 · 경쟁"
        : "한 진동 · 비교"
      : guided()
        ? variant
          ? "2질량 · 전환"
          : "2질량 · 유지"
        : pair
          ? "2질량 모델"
          : "기존 모델";
    draw();
    try {
      if (!preview) {
        context ??= new AudioContext();
        await context.resume();
        job.signal.throwIfAborted();
      }
      const body = voice.value as BodyName;
      const music = mode.value === "anthem";
      const text = music
        ? anthemScore(body).plan
        : sustained()
          ? "아"
          : validateInput(input("input").value, false);
      const profile = call<{ f0: number }>("koSpeaker", { body });
      const nasal = value("n");
      const tone = color();
      const amount = variant ? value("amount") / 100 : 0;
      const shapePlan = (plan: Plan) => {
        if (free()) pressurePlan(plan);
        if (tone) colorPlan(plan, body, tone, amount, value("r") / 1000);
        else if (guided()) foldLesson(plan, body, variant, value("r") / 1000);
        if (nasal > 0 && tone !== "nasal")
          plan.gestures.push({
            t0: 0,
            t1: plan.end,
            rampIn: 0.02,
            rampOut: 0.02,
            strength: 3,
            targets: { velum: nasal },
            label: "nasal port",
          });
        return plan;
      };
      pause.disabled = false;
      pause.textContent = "취소";
      status.textContent = "성대 진동을 계산하고 있습니다.";
      const result =
        cache.get(variant) ??
        (await synthesize(
          text,
          false,
          job.signal,
          body,
          {
            f0: profile.f0,
            shapePlan,
            folds: {
              mechanical: pair,
              modes: free() ? (variant ? "competing" : "body") : undefined,
              vibratoRate: tone === "vibrato" ? value("speed") : undefined,
              shapeTension:
                tone === "mix" || tone === "pressed"
                  ? colorTension(amount, tone === "pressed")
                  : mode.value === "transition" && variant
                    ? registerShape
                    : undefined,
              pressure: value("p"),
              mass: value("m"),
              tension: value("k"),
              contact: value("c"),
            },
          },
          "studio",
          music
            ? undefined
            : {
                mode:
                  mode.value === "melody"
                    ? "melody"
                    : sustained()
                      ? "level"
                      : "text",
              },
          (partial, n) => {
            if (task === job)
              status.textContent =
                "합성 중 · " +
                Math.floor((100 * n) / partial.samples.length) +
                "%";
          },
        ));
      job.signal.throwIfAborted();
      task = undefined;
      take = result;
      cache.set(variant, take);
      if (free()) {
        measured = inspectBreak(take);
        if (holds.every((at) => measured!.frames[Math.round(at * 100)].hz > 0))
          clip = compareWindows(take, holds);
      }
      if (guided()) {
        analysis = inspectLesson(take);
        if (
          checkpoints
            .slice(0, 2)
            .every((at) => analysis!.series[Math.round(at * 100)].hz > 0)
        )
          clip = compareWindows(take);
      }
      report();
      seek.disabled = slow.disabled = false;
      seek.max = String(duration());
      url = speechUrl(take);
      save.href = url;
      save.download =
        "CHIMERA-" +
        body +
        "-" +
        mode.value +
        (tone
          ? "-" +
            amount +
            (tone === "vibrato" ? "-" + value("speed") + "Hz" : "") +
            ".wav"
          : free()
            ? "-" + value("p") + (variant ? "-competing.wav" : "-body.wav")
            : guided()
              ? "-" +
                value("r") +
                "ms-" +
                (variant ? "change" : "hold") +
                ".wav"
              : pair
                ? "-two-mass.wav"
                : "-reference.wav");
      save.hidden = false;
      if (preview) {
        position = bestPosition();
        draw();
        pause.textContent = "처음부터 듣기";
        status.textContent = tone
          ? "② 변화 구간을 표시합니다. 변화 듣기로 소리를 확인하세요."
          : free()
            ? "②에서 멈춘 화면입니다. 두 진동 듣기를 눌러 처음부터 들어 보세요."
            : guided()
              ? "②에서 멈춘 화면입니다. 전환 듣기를 눌러 처음부터 들어 보세요."
              : "첫 모음의 합성 결과입니다. 1/100 속도로 움직임을 관찰하세요.";
      } else play(0);
    } catch (e) {
      if (job.signal.aborted) return;
      cancel();
      status.textContent =
        e instanceof Error ? e.message : "소리를 만들 수 없습니다.";
    }
  }
  pause.onclick = async () => {
    if (task) {
      cancel();
      draw();
      status.textContent = "합성을 취소했습니다.";
      return;
    }
    if (source) {
      const matched = comparing;
      stop();
      draw();
      status.textContent = matched
        ? "비교 정지 · 계속 듣기를 누르면 이 위치부터 원래 음량으로 재생합니다."
        : "일시정지";
      return;
    }
    const fromStart = pause.textContent !== "계속 듣기";
    const current = take;
    context ??= new AudioContext();
    await context.resume();
    if (current === take) play(fromStart ? 0 : position);
  };
  slow.onclick = () => {
    if (!take) return;
    if (inspecting) {
      stop();
      draw();
      status.textContent = "확대를 멈췄습니다.";
      return;
    }
    stop();
    inspecting = true;
    const start = windowStart(),
      began = performance.now();
    slow.textContent = "확대 멈추기";
    status.textContent = "무음 관찰 · 선택한 32 ms를 3.2초 동안 반복합니다.";
    function step() {
      if (!inspecting) return;
      draw(start + ((performance.now() - began) % 3200) / 100000, start);
      raf = requestAnimationFrame(step);
    }
    step();
  };
  function jump(target: number | undefined) {
    if (!take || target === undefined) return;
    stop();
    position = target;
    draw();
    status.textContent =
      "선택한 위치에서 진동을 확대하거나 계속 들을 수 있습니다.";
  }
  seek.oninput = () => jump(seek.valueAsNumber);
  button("peak").onclick = () => {
    jump(analysis?.peak);
    get("scope").scrollIntoView({ block: "nearest" });
  };
  button("touch").onclick = () => {
    jump(analysis?.touch);
    get("scope").scrollIntoView({ block: "nearest" });
  };
  stops.forEach((b, i) => (b.onclick = () => jump(checkpoints[i])));
  sampleStops.forEach((b, i) => (b.onclick = () => jump(holds[i])));
  for (const name of ["up", "down"] as const)
    button(name).onclick = () => {
      jump(measured?.[name]?.time);
      get("scope").scrollIntoView({ block: "nearest" });
    };
  plot.onclick = chart.onclick = (e) =>
    jump(
      duration() *
        Math.max(
          0,
          Math.min(
            1,
            (e.offsetX - 12) / ((free() ? plot : chart).clientWidth - 24),
          ),
        ),
    );
  button("listen").onclick = button("match").onclick = async () => {
    const current = take;
    context ??= new AudioContext();
    await context.resume();
    if (current === take && clip) play(0, true);
  };
  button("old").onclick = () => run(false);
  button("new").onclick = () => run(true);
  button("reset").onclick = () => {
    for (const p of [...params, "amount", "speed"])
      input(p).value = input(p).defaultValue;
    changed();
  };
  for (const el of [voice, mode, input("input"), ...params.map(input)])
    el.oninput = changed;
  for (const id of ["amount", "speed"]) {
    input(id).oninput = changed;
    input(id).onchange = () => {
      if (color()) void run(true, true);
    };
  }
  const resize = new ResizeObserver(() => {
    if (view.clientWidth && analysis?.peak !== undefined)
      growth(
        get<HTMLCanvasElement>("growth"),
        take!.foldTrace!,
        analysis.peak,
        analysis.touch,
      );
    if (view.clientWidth && !source && !inspecting) draw();
  });
  resize.observe(view);
  let first = true;
  return {
    show() {
      labels();
      if (first) {
        first = false;
        void run(true, true);
      } else {
        draw();
        status.textContent = "듣기를 눌러 다시 합성하세요.";
      }
    },
    leave() {
      cancel();
      cache.clear();
      void context?.close();
      context = undefined;
    },
  };
}
