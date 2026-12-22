import type { BodyName } from "../worklet/protocol.ts";
import { call } from "../wasm/chimera.ts";
import type { Plan } from "../wasm/engine.ts";
import { anthemScore } from "./anthem.ts";
import { section, trace, spectrum } from "./foldScope.ts";
import { speechUrl } from "./speechAudio.ts";
import { synthesize, validateInput, type Utterance } from "./synthesize.ts";

const get = <T extends HTMLElement = HTMLElement>(name: string) =>
  document.getElementById("fold-" + name) as T;
const input = (name: string) => get<HTMLInputElement>(name);
const button = (name: string) => get<HTMLButtonElement>(name);
const params = ["p", "n", "m", "k", "c"];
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

  function draw(time = position, start = windowStart()) {
    const t = take?.frames[Math.round(time * 100)]?.t;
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
  function stop() {
    if (source && context) {
      position = Math.min(
        duration(),
        Math.max(0, context.currentTime - origin),
      );
      source.onended = null;
      source.stop();
      source.disconnect();
      source = undefined;
    }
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
    position = 0;
  }
  function labels() {
    for (const name of params) {
      const v = value(name);
      get(name + "-value").textContent =
        name === "p"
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
    get("words").hidden = mode.value === "level" || mode.value === "anthem";
  }
  function changed() {
    cancel();
    cache.clear();
    labels();
    draw();
    status.textContent = "설정이 바뀌었습니다. 들을 모델을 선택하세요.";
  }
  function play(at: number) {
    if (!take || !context) return;
    stop();
    const audio = context.createBuffer(1, take.samples.length, take.rate);
    audio.copyToChannel(take.samples, 0);
    source = context.createBufferSource();
    source.buffer = audio;
    source.connect(context.destination);
    position = at >= audio.duration - 0.005 ? 0 : at;
    origin = context.currentTime - position;
    source.onended = () => {
      stop();
      // Park inside a vowel so the last observed cycles can be inspected.
      position = bestPosition();
      draw();
      pause.textContent = "다시 듣기";
      status.textContent =
        "재생 완료 · 모음의 진동을 확대하거나 원하는 위치로 이동하세요.";
    };
    source.start(0, position);
    pause.textContent = "일시정지";
    status.textContent =
      value("p") === 0
        ? "폐 압력 0 · 성대 진동은 멈추고 입을 움직이는 약한 소리만 남을 수 있습니다."
        : "슬라이더로 이동하거나 1/100 속도로 진동을 살펴보세요.";
    function tick() {
      if (!context || !source) return;
      position = Math.min(
        duration(),
        Math.max(0, context.currentTime - origin),
      );
      draw();
      raf = requestAnimationFrame(tick);
    }
    tick();
  }
  function bestPosition() {
    const frame = take?.frames.find(({ t }) => t.voicing > 0.85 && t.f0 > 0);
    return Math.min(duration(), (frame?.t.clock ?? 0.3) + 0.035);
  }
  async function run(mechanical: boolean, preview = false) {
    cancel();
    if (!preview && window.matchMedia("(max-width: 780px)").matches)
      get("scope").scrollIntoView({ block: "start" });
    const job = new AbortController();
    task = job;
    pair = mechanical;
    get("model").textContent = pair ? "2질량 모델" : "기존 모델";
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
        : mode.value === "level"
          ? "아"
          : validateInput(input("input").value, false);
      const profile = call<{ f0: number }>("koSpeaker", { body });
      const nasal = value("n");
      const shapePlan = (plan: Plan) => {
        if (nasal > 0)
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
        cache.get(pair) ??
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
                    : mode.value === "level"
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
      cache.set(pair, take);
      seek.disabled = slow.disabled = false;
      seek.max = String(duration());
      url = speechUrl(take);
      save.href = url;
      save.download =
        "CHIMERA-" +
        body +
        "-" +
        mode.value +
        (pair ? "-two-mass.wav" : "-reference.wav");
      save.hidden = false;
      if (preview) {
        position = bestPosition();
        draw();
        pause.textContent = "처음부터 듣기";
        status.textContent =
          "첫 모음의 합성 결과입니다. 1/100 속도로 움직임을 관찰하세요.";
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
      stop();
      draw();
      status.textContent = "일시정지";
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
  seek.oninput = () => {
    const target = seek.valueAsNumber;
    stop();
    position = target;
    draw();
    status.textContent =
      "선택한 위치에서 진동을 확대하거나 계속 들을 수 있습니다.";
  };
  button("old").onclick = () => run(false);
  button("new").onclick = () => run(true);
  button("reset").onclick = () => {
    for (const p of params) input(p).value = input(p).defaultValue;
    changed();
  };
  for (const el of [voice, mode, input("input"), ...params.map(input)])
    el.oninput = changed;
  const resize = new ResizeObserver(() => {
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
        status.textContent = "모델을 선택해 다시 들어 보세요.";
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
