import { initChimera } from "../src/wasm/chimera.ts";
import {
  createIcons,
  ArrowUpRight,
  Fingerprint,
  Upload,
  Music2,
  Type,
  Plus,
  Trash2,
  SlidersHorizontal,
  Play,
  Pause,
  SkipBack,
  Download,
  X,
  FileMusic,
  Square,
} from "lucide";
import { example, pitch, seconds, validate } from "./score.js";
import { staff } from "./staff.js";
import { dialogs } from "./dialogs.js";
const $ = (s) => document.querySelector(s);
const icons = () =>
  createIcons({
    icons: {
      ArrowUpRight,
      Fingerprint,
      Upload,
      Music2,
      Type,
      Plus,
      Trash2,
      SlidersHorizontal,
      Play,
      Pause,
      SkipBack,
      Download,
      X,
      FileMusic,
      Square,
    },
  });
let score = example(),
  voice = "female",
  selected = 0,
  engine,
  draw,
  take,
  job,
  active = -1,
  animation,
  last = 0,
  url,
  ready = false;
const player = new Audio();
const duration = () => seconds(score) + 0.48;
const format = (t) =>
  Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const compact = matchMedia("(max-width:660px)");
const status = (s) => ($("#status").textContent = s);
const warning = (s) => {
  $("#warning").textContent = s;
  $("#warning").hidden = !s;
};
const shift = () => Number($("#shift").value);
for (let m = 36; m <= 88; m++) $("#pitch").add(new Option(pitch(m), m));
$("#pitch").add(new Option("쉼표", 0));
for (let s = -12; s <= 12; s++)
  $("#shift").add(new Option(s > 0 ? "+" + s : s, s));
$("#shift").value = "0";
function select(i) {
  selected = i;
  const n = score.notes[i];
  $("#index").textContent = String(i + 1).padStart(2, "0");
  $("#pitch").value = n.midi;
  $("#beats").value = Number(n.beats.toFixed(4));
  $("#word").value = n.lyric;
  $("#word").disabled = !n.midi;
  $("#staff .selected")?.classList.remove("selected");
  $('[data-i="' + i + '"]')?.classList.add("selected");
}
function pose(t = 0, dt = 0) {
  const n = score.notes[active >= 0 ? active : selected] ?? score.notes[0];
  $("#syllable").textContent = n.lyric || "쉼";
  $("#target").textContent = pitch(n.midi ? n.midi + shift() : 0);
  const hz = draw?.(voice, take, t, dt);
  $("#hz").textContent = (hz || "—") + " Hz";
}
function display(t) {
  $("#seek").value = t;
  $("#time").textContent = format(t) + " / " + format(duration());
}
function paint() {
  active = -1;
  $("#staff").innerHTML = staff(score, compact.matches);
  $("#stats").textContent =
    score.meter +
    " 박자  ·  " +
    score.notes.filter((n) => n.midi).length +
    "음";
  $("#bpm").value = score.bpm;
  $("#title").textContent = score.title;
  $("#seek").max = duration();
  select(selected);
  pose();
}
function mode(state) {
  $("#download").disabled = state === "busy" || !ready;
  const [name, label] =
    state === "play"
      ? ["pause", "일시 정지"]
      : state === "busy"
        ? ["square", "합성 취소"]
        : ["play", "노래 재생"];
  $("#play").innerHTML = '<i data-lucide="' + name + '"></i>';
  $("#play").setAttribute("aria-label", label);
  $("#live").textContent = state === "play" ? "SINGING" : "STANDBY";
  $("#live").classList.toggle("on", state === "play");
  icons();
}
function stop() {
  job?.abort();
  job = null;
  player.pause();
  cancelAnimationFrame(animation);
  if (take) player.currentTime = 0;
  $("#staff .active")?.classList.remove("active");
  active = -1;
  display(0);
  pose();
  mode("idle");
  status(take ? "다시 듣기" : "노래 듣기");
}
function invalidate() {
  stop();
  if (url) {
    URL.revokeObjectURL(url);
    player.removeAttribute("src");
    player.load();
  }
  take = url = null;
  pose();
}
function replace(s, source) {
  invalidate();
  score = s;
  selected = 0;
  if (source) {
    $("#reset").hidden = source === "DEMO SCORE";
    $("#origin").textContent = source;
    $("#staff").scrollTop = 0;
  }
  paint();
  display(0);
  warning(s.warning);
}
function edit(fn, i = selected) {
  const s = structuredClone(score);
  try {
    fn(s);
    validate(s);
    invalidate();
    score = s;
    selected = i;
    paint();
    display(0);
    warning(score.warning);
  } catch (e) {
    warning(e.message);
    paint();
  }
}
function frame(t) {
  let end = 0.32;
  let index = score.notes.findIndex(
    (n) => (end += (n.beats * 60) / score.bpm) > t,
  );
  if (index < 0) index = score.notes.length - 1;
  if (active !== index) {
    $("#staff .active")?.classList.remove("active");
    active = index;
    const el = $('[data-i="' + active + '"]');
    el.classList.add("active");
    const box = el.getBoundingClientRect(),
      parent = $("#staff"),
      rect = parent.getBoundingClientRect();
    if (box.top < rect.top || box.bottom > rect.bottom)
      parent.scrollTop += box.top - rect.top - 12;
  }
  pose(t, Math.max(0, Math.min(0.05, t - last)));
  last = t;
  display(t);
}
function tick() {
  frame(player.currentTime);
  if (!player.paused) animation = requestAnimationFrame(tick);
}
async function perform(save) {
  if (!ready) return;
  if (job) {
    stop();
    return;
  }
  if (!save && !player.paused) {
    player.pause();
    mode("idle");
    status("일시 정지");
    return;
  }
  try {
    if (!take) {
      if (
        score.notes.some(
          (n) => n.midi && (n.midi + shift() < 30 || n.midi + shift() > 90),
        )
      )
        throw Error("보컬의 음역을 벗어났어요. 조옮김을 조절해 주세요.");
      job = new AbortController();
      $("#download").disabled = true;
      mode("busy");
      status("합성 중 0%");
      take = await engine.sing(
        score,
        voice,
        shift(),
        $("#style").value,
        job.signal,
        (p) => status("합성 중 " + p + "%"),
      );
      job = null;
      player.src = url = engine.speechUrl(take);
      player.currentTime = Number($("#seek").value);
      mode("idle");
      status("노래 듣기");
    }
    if (save) {
      const a = document.createElement("a");
      a.href = url;
      a.download = score.title + "-CHIMERA.wav";
      a.click();
    } else {
      await player.play();
      status("노래하는 중");
      mode("play");
      tick();
    }
  } catch (e) {
    if (e.name === "AbortError") return;
    job = null;
    mode("idle");
    status("다시 듣기");
    warning(
      e.name === "NotAllowedError" ? "재생을 한 번 더 눌러 주세요." : e.message,
    );
  }
}
player.onended = stop;
$("#play").onclick = () => perform(false);
$("#download").onclick = () => perform(true);
$("#stop").onclick = stop;
$("#seek").oninput = (e) => {
  const t = Number(e.target.value);
  if (take) player.currentTime = t;
  frame(t);
  $("#staff .active")?.classList.remove("active");
  active = -1;
  pose(t);
};
$("#staff").onclick = (e) => {
  const g = e.target.closest("[data-i]");
  if (!g) return;
  if (!player.paused || job) stop();
  select(+g.dataset.i);
  const t = selected
    ? 0.32 + seconds({ ...score, notes: score.notes.slice(0, selected) })
    : 0;
  if (take) player.currentTime = t;
  frame(t);
};
$("#staff").onkeydown = (e) => {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    $("#staff").onclick(e);
  }
};
$("#pitch").onchange = (e) =>
  edit((s) => (s.notes[selected].midi = +e.target.value));
$("#word").onchange = (e) =>
  edit((s) => {
    const l = e.target.value.normalize("NFC");
    if (!/^([가-힣] ?|-)$/.test(l))
      throw Error("한글 한 음절 또는 - 를 입력하세요.");
    s.notes[selected].lyric = l;
  });
$("#beats").onchange = (e) =>
  edit((s) => (s.notes[selected].beats = +e.target.value));
$("#bpm").onchange = (e) => edit((s) => (s.bpm = +e.target.value));
$("#add").onclick = () =>
  edit(
    (s) =>
      s.notes.splice(selected + 1, 0, {
        midi: s.notes[selected].midi || 60,
        beats: 1,
        lyric: "라",
      }),
    selected + 1,
  );
$("#del").onclick = () =>
  edit((s) => s.notes.splice(selected, 1), Math.max(0, selected - 1));
$("#shift").onchange = $("#style").onchange = () => {
  invalidate();
  warning(score.warning);
};
$("#voices").onclick = (e) => {
  if (!e.target.dataset.voice) return;
  voice = e.target.dataset.voice;
  $("#shift").value = voice === "male" ? "-12" : "0";
  for (const b of $("#voices").children)
    b.setAttribute("aria-pressed", b.dataset.voice === voice);
  invalidate();
  warning(score.warning);
};
$("#reset").onclick = () => replace(example(), "DEMO SCORE");
dialogs(() => score, replace);
compact.onchange = paint;
icons();
paint();
display(0);
try {
  await initChimera("/chimera.wasm");
  engine = await import("./engine.js");
  draw = engine.stage($("#mouth"));
  new ResizeObserver(() => pose(player.currentTime)).observe($("#mouth"));
  pose();
  status("노래 듣기");
  ready = true;
  $("#download").disabled = $("#play").disabled = false;
} catch (e) {
  status("엔진 로드 실패");
  warning(e.message);
}
