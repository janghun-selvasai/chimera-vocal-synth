import { clipEditor, clockText } from "./clip.js";
import { backing, mix, lead } from "./accompaniment.js";
import { keys } from "./music.js";
import { openRecorder, record } from "./record.js";
import { runVoice } from "./voice-job.js";
import { StreamPlayer } from "./stream.js";
import { initChimera } from "../src/wasm/chimera.ts";
import {
  createIcons,
  Video,
  Scissors,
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
import { example, pitch, seconds, validate, isVocal } from "./score.js";
import { staff } from "./staff.js";
import { dialogs } from "./dialogs.js";
const $ = (s) => document.querySelector(s);
const icons = () =>
  createIcons({
    icons: {
      Video,
      Scissors,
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
  bed,
  mixed,
  movie,
  filmURL,
  activePart,
  last = 0,
  url,
  ready = false;
const player = new StreamPlayer();
const duration = () => seconds(score) + 0.48;
const sampleCount = () =>
  Math.ceil(
    (score.notes.reduce((t, n) => t + (n.beats * 60) / score.bpm, lead) +
      0.16) *
      player.rate,
  );
const clips = clipEditor(
  sampleCount,
  player.rate,
  () => (player.paused ? Number($("#seek").value) : player.currentTime),
  () => {
    endPreview();
    exportButtons();
  },
);
let previewing = false;
function endPreview() {
  if (!previewing) return;
  previewing = false;
  player.pause();
  cancelAnimationFrame(animation);
  mode("idle");
  status("미리 듣기 종료");
}
function exportButtons() {
  const range = clips.range();
  const disabled =
    !ready ||
    !range ||
    (!!job && (!job.streaming || (take?.ready ?? 0) < range.to));
  $("#download").disabled = disabled;
  $("#record").disabled = !movie && disabled;
  $("#hearClip").disabled = !ready || !range || (!!job && !job.streaming);
  $("#clipPanel").inert = $("#clipToggle").inert =
    !!movie || (!!job && !job.streaming);
  const part = range?.suffix ? "선택 구간 " : "";
  $("#download").title = part + "WAV 저장";
  if (!movie) $("#record").title = part + "영상 만들기";
}
const format = (t) =>
  Math.floor(t / 60) + ":" + String(Math.floor(t % 60)).padStart(2, "0");
const compact = matchMedia("(max-width:660px)");
const status = (s) => ($("#status").textContent = s);
const warning = (s) => {
  $("#warning").textContent = s;
  $("#warning").hidden = !s;
};
const shift = () => Number($("#shift").value);
for (const [i, k] of keys.entries()) {
  const f = i - 7;
  $("#key").add(
    new Option(
      k + " · " + (f ? (f < 0 ? "♭" : "♯") + Math.abs(f) : "조표 없음"),
      f,
    ),
  );
}
function updateKey() {
  $("#key").value = score.fifths || 0;
  for (let m = 36; m <= 88; m++)
    $("#pitch").options[m - 36].text = pitch(m, score.fifths);
}
$("#key").onchange = () =>
  edit((s) => {
    s.fifths = Number($("#key").value);
  });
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
  $("#syllable").textContent = n.lyric || (n.midi ? "연주" : "쉼");
  $("#target").textContent = pitch(n.midi ? n.midi + shift() : 0, score.fifths);
  const hz = draw?.(voice, take, t, dt);
  $("#hz").textContent = (hz || "—") + " Hz";
}
function display(t) {
  $("#seek").value = t;
  $("#time").textContent = format(t) + " / " + format(duration());
}
let vocalStart;
function paint() {
  vocalStart = lead;
  for (const n of score.notes) {
    if (isVocal(n)) break;
    vocalStart += (n.beats * 60) / score.bpm;
  }
  if (!score.notes.some(isVocal)) vocalStart = 0;
  active = -1;
  updateKey();
  activePart = null;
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
  exportButtons();
  $("#hearClip").innerHTML = previewing
    ? '<i data-lucide="square"></i>듣기 중지'
    : '<i data-lucide="play"></i>미리 듣기';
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
  if (movie) {
    movie.abort();
    return;
  }
  previewing = false;
  if (job) {
    job.abort();
    player.reset();
    mixed = bed = take = null;
  }
  job = null;
  player.pause();
  cancelAnimationFrame(animation);
  player.currentTime = 0;
  $("#staff .active")?.classList.remove("active");
  active = -1;
  activePart = null;
  display(0);
  pose();
  mode("idle");
  status(take ? "다시 듣기" : "노래 듣기");
}
function invalidate() {
  stop();
  if (url) URL.revokeObjectURL(url);
  player.reset();
  mixed = bed = take = url = null;
  if (ready) status("노래 듣기");
  pose();
}
let bandChosen = false;
function replace(s, source) {
  invalidate();
  score = s;
  selected = 0;
  if (source) {
    clips.reset();
    const printed = s.chords?.some(Boolean) || s.changes?.some((c) => c.length);
    const band = $("#band");
    band.querySelector('[value="chords"]').disabled = !printed;
    if (!bandChosen) band.value = printed ? "chords" : "printed";
    else if (!printed && band.value === "chords") band.value = "printed";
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
    const retimed =
      s.bpm !== score.bpm ||
      s.notes.length !== score.notes.length ||
      s.notes.some((n, i) => n.beats !== score.notes[i].beats);
    score = s;
    if (retimed) clips.reset();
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
  const beat = (Math.max(0, t - lead) * score.bpm) / 60;
  const el =
    Array.from(document.querySelectorAll('[data-i="' + index + '"]')).findLast(
      (n) => Number(n.dataset.at) <= beat + 0.0001,
    ) || $('[data-i="' + index + '"]');
  if (activePart !== el) {
    activePart?.classList.remove("active");
    activePart = el;
    active = index;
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
  if (player.paused) return;
  frame(player.currentTime);
  const progress = take
    ? Math.floor((100 * take.ready) / take.samples.length)
    : 0;
  const label = player.waiting
    ? "소리 준비 중 " + progress + "%"
    : vocalStart > 1.5 && player.currentTime < vocalStart
      ? "첫 가사까지 " + Math.ceil(vocalStart - player.currentTime) + "초"
      : previewing
        ? "구간 미리 듣기"
        : job
          ? "재생 중 · 합성 " + progress + "%"
          : "노래하는 중";
  if ($("#status").textContent !== label) status(label);
  animation = requestAnimationFrame(tick);
}
function lockFilm(on, offline = false) {
  for (const el of document.querySelectorAll(
    "header,.title,.grid .sheet,aside,footer,#play,#download,#seek,#stop,#clipToggle,#clipPanel",
  ))
    el.inert = on;
  $("#record").classList.toggle("rolling", on);
  $("#record").innerHTML = on
    ? '<i data-lucide="square"></i><span>' +
      (offline ? "취소" : "종료") +
      "</span>"
    : '<i data-lucide="video"></i><span>영상</span>';
  const label = on
    ? offline
      ? "영상 만들기 취소"
      : "녹화 종료"
    : "영상 만들기";
  $("#record").setAttribute("aria-label", label);
  $("#record").title = label;
  $("#live").textContent = on ? (offline ? "EXPORT" : "REC") : "STANDBY";
  $("#live").classList.toggle("on", on);
  icons();
}
function clearFilm() {
  if (filmURL) URL.revokeObjectURL(filmURL);
  filmURL = null;
  $("#movieResult").hidden = true;
}
$("#dismiss").onclick = clearFilm;
function render(ctl, update) {
  if (take.ready >= ctl.until) return Promise.resolve();
  return runVoice(
    {
      score,
      voice,
      shift: shift(),
      style: $("#style").value,
      length: take.samples.length,
      until: ctl.until,
    },
    engine,
    ctl.signal,
    ({ pcm, offset, frames }) => {
      ctl.signal.throwIfAborted();
      take.samples.set(pcm, offset);
      take.frames.push(...frames);
      take.ready = offset + pcm.length;
      update();
    },
  );
}
async function prepare(stream, until = sampleCount()) {
  if (mixed && take.ready >= until) return;
  if (
    score.notes.some(
      (n) => isVocal(n) && (n.midi + shift() < 30 || n.midi + shift() > 90),
    )
  )
    throw Error("보컬의 음역을 벗어났어요. 조옮김을 조절해 주세요.");
  const instrumental = !score.notes.some(isVocal);
  if (
    instrumental &&
    ($("#band").value === "off" || !Number($("#volume").value))
  )
    throw Error("가사가 없는 악보입니다. 반주를 켜거나 가사를 입력해 주세요.");
  const ctl = (job = new AbortController());
  ctl.streaming = stream;
  ctl.until = until;
  mode(stream ? "play" : "busy");
  status("합성 중 0%");

  take ??= {
    rate: 48000,
    samples: new Float32Array(sampleCount()),
    frames: [],
    ready: 0,
  };
  if (instrumental) take.ready = take.samples.length;
  let cursor = 0;
  function update() {
    if (!stream)
      status(
        "합성 중 " +
          Math.min(100, Math.floor((100 * take.ready) / until)) +
          "%",
      );
    if (take.ready === cursor) return;
    mixed = mix(take, bed?.(take.ready), ctl.volume, mixed, cursor, take.ready);
    cursor = take.ready;
    player.push(mixed, cursor);
    if (stream && $("#download").disabled && !$("#clipPanel").hidden)
      exportButtons();
  }
  ctl.remix = () => {
    const style = $("#band").value;
    if (!bed && style !== "off") bed = backing(score, shift(), style, take);
    ctl.volume = Number($("#volume").value);
    cursor = 0;
    mixed = null;
    update();
  };
  ctl.remix();
  await render(ctl, update);
  ctl.signal.throwIfAborted();
  job = null;
  if (movie) return;
  mode(player.paused ? "idle" : "play");
  if (player.paused) status(stream ? "일시 정지" : "노래 듣기");
}
async function perform(action) {
  if (!ready) {
    warning("합성 엔진을 준비하는 중입니다. 잠시 뒤 재생을 눌러 주세요.");
    return;
  }
  if (movie) {
    movie.abort();
    return;
  }
  if (job && !job.streaming) {
    stop();
    return;
  }
  const preview = action === "preview";
  if (previewing && (preview || action === "play")) return endPreview();
  if (action === "play" && !player.paused) {
    player.pause();
    cancelAnimationFrame(animation);
    mode("idle");
    status("일시 정지");
    return;
  }
  let session;
  const returnTo = Number($("#seek").value);
  try {
    const range = clips.range();
    if (action !== "play" && !range) return;
    // An early clip export may have stopped the worker after a prefix.
    // Restart from the original score only when a later sample is requested.
    const needed = action === "play" ? sampleCount() : range.to;
    if ((job && job.until < needed) || (!job && take && take.ready < needed)) {
      const t = Number($("#seek").value);
      invalidate();
      display(t);
    }
    if (action === "play" || preview) {
      previewing = preview;
      if (preview) player.pause();
      cancelAnimationFrame(animation);
      player.currentTime = preview
        ? range.from / player.rate
        : Number($("#seek").value) >= duration()
          ? 0
          : Number($("#seek").value);
      const resume = player.play(preview ? range.to : Infinity);
      mode("play");
      tick();
      if (job) await resume;
      else {
        await Promise.all([resume, prepare(true, needed)]);
      }
      return;
    }
    if (action === "record") {
      endPreview();
      player.pause();
      cancelAnimationFrame(animation);
      mode("idle");
      session = openRecorder();
    }
    await prepare(false, needed);
    const samples = mixed.subarray(range.from, range.to);
    const filename = score.title + "-CHIMERA" + range.suffix;
    if (action === "wav") {
      const a = document.createElement("a");
      if (url) URL.revokeObjectURL(url);
      a.href = url = engine.speechUrl({ ...take, samples });
      a.download = filename + ".wav";
      a.click();
    } else if (action === "record") {
      movie = new AbortController();
      movie.offline = session.offline;
      lockFilm(true, movie.offline);
      status("영상 준비 중");
      const result = await record(
        session,
        score,
        samples,
        take.rate,
        voice,
        frame,
        movie.signal,
        (p) => {
          if (p === null) {
            movie.offline = false;
            lockFilm(true);
            status("실시간 녹화 · 탭을 유지하세요");
          } else status("영상 만드는 중 " + p + "%");
        },
        range.from / take.rate,
      );
      clearFilm();
      filmURL = URL.createObjectURL(result.blob);
      $("#movieLink").href = filmURL;
      $("#movieLink").download = filename + "." + result.ext;
      $("#movieResult span").textContent = range.suffix
        ? clockText(Math.round((range.from * 100) / take.rate)) +
          " – " +
          clockText(Math.ceil((range.to * 100) / take.rate)) +
          " 구간 영상"
        : "공연 영상이 준비됐어요.";
      $("#movieResult").hidden = false;
      $("#movieResult").scrollIntoView({ block: "nearest" });
    }
  } catch (e) {
    if (e.name === "AbortError") return;
    stop();
    status("다시 듣기");
    warning(
      e.name === "NotAllowedError" ? "재생을 한 번 더 눌러 주세요." : e.message,
    );
  } finally {
    session?.ctx?.close();
    if (session && movie) {
      movie = null;
      lockFilm(false);
      mode("idle");
      player.currentTime = returnTo;
      frame(returnTo);
      status("노래 듣기");
    }
  }
}
function remix(reset) {
  endPreview();
  const playing = !player.paused;
  const t = Number($("#seek").value);
  if (job) {
    if (reset) bed = null;
    job.remix();
    player.currentTime = t;
    return;
  }
  player.reset();
  cancelAnimationFrame(animation);
  if (url) URL.revokeObjectURL(url);
  url = mixed = null;
  if (reset) bed = null;
  mode("idle");
  display(t);
  status("노래 듣기");
  if (playing) perform("play");
}
$("#volume").oninput = () =>
  ($("#amount").textContent = $("#volume").value + "%");
$("#volume").onchange = () => remix(false);
$("#band").onchange = () => {
  bandChosen = true;
  $("#volume").disabled = $("#band").value === "off";
  remix(true);
};
player.onended = () => {
  if (!previewing) return stop();
  const t = player.limit / player.rate;
  endPreview();
  frame(t);
};
$("#hearClip").onclick = () => perform("preview");
$("#play").onclick = () => perform("play");
$("#download").onclick = () => perform("wav");
$("#record").onclick = () => perform("record");
$("#stop").onclick = stop;
$("#seek").oninput = (e) => {
  endPreview();
  const t = Number(e.target.value);
  if (t >= duration() && !player.paused) return stop();
  player.currentTime = t;
  frame(t);
};
$("#staff").onclick = (e) => {
  const g = e.target.closest("[data-i]");
  if (!g) return;
  if (job && !job.streaming) stop();
  endPreview();
  select(+g.dataset.i);
  const t = Number(g.dataset.at)
    ? lead + (Number(g.dataset.at) * 60) / score.bpm
    : 0;
  player.currentTime = t;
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
    if (l && !/^([가-힣] ?|-)$/.test(l))
      throw Error(
        "한글 한 음절이나 - 를 입력하세요. 비우면 반주로 연주합니다.",
      );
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
        lyric: "",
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
$("#reset").onclick = () => {
  imports.clearPages();
  replace(example(), "DEMO SCORE");
};
const imports = dialogs(() => score, replace);
document.addEventListener(
  "drop",
  (e) => {
    if (movie) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },
  true,
);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && movie && !movie.offline) {
    movie.abort();
    warning("탭을 벗어나 녹화된 구간까지만 저장합니다.");
  }
});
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
  $("#play").disabled = false;
  exportButtons();
} catch (e) {
  status("엔진 로드 실패");
  warning(e.message);
}
