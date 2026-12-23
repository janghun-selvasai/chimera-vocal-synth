import { syllables, rate } from "./melody.js";
const $ = (s) => document.querySelector(s);
const formats =
  /\.(wav|mp3|m4a|flac|mp4|mov|webm|ogg|opus|aac|mkv|m4v|aiff?)$/i;
export const isRecording = (file) =>
  file &&
  !/\.(mid|midi|musicxml|xml)$/i.test(file.name) &&
  (/^(audio|video)\//.test(file.type) || formats.test(file.name));
const maxSeconds = 180;
const trimName = (name) => name.replace(formats, "");
function range(player) {
  const start = $("#clipFrom").valueAsNumber,
    end = $("#clipTo").valueAsNumber;
  if (!(start >= 0 && end > start && end <= player.duration + 0.01))
    throw Error("시작과 끝 시간을 확인해 주세요.");
  if (end - start > maxSeconds + 0.001)
    throw Error("180초 이하의 구간을 선택해 주세요.");
  return [start, end];
}
async function decode(file, start, end) {
  const ctx = new OfflineAudioContext(1, 1, rate);
  let audio;
  try {
    audio = await ctx.decodeAudioData(await file.arrayBuffer());
  } catch {
    throw Error(
      "이 브라우저에서 소리를 읽지 못했습니다. 오디오 트랙이 있는 MP4, WAV 또는 MP3를 사용해 주세요.",
    );
  }
  const first = Math.round(start * rate);
  const samples = new Float32Array(
    Math.max(0, Math.min(Math.round(end * rate), audio.length) - first),
  );
  if (samples.length < rate * 0.2)
    throw Error("노래가 들리는 구간을 조금 더 길게 선택해 주세요.");
  for (let c = 0; c < audio.numberOfChannels; c++) {
    const channel = audio.getChannelData(c);
    for (let i = 0; i < samples.length; i++)
      samples[i] += channel[first + i] / audio.numberOfChannels;
  }
  return samples;
}
export function mediaInput({ show, error, replace, stop, sing, locked }) {
  const player = $("#listenClip"),
    dialog = $("dialog"),
    source = new Audio();
  let file, active, url, rangeEnd, job, draft;
  const report = (s) => ($("#processing").textContent = s);
  function stopAudio() {
    player.pause();
    source.pause();
  }
  const sourceLabel = () =>
    ($("#listenSource span").textContent = source.paused
      ? "원음 듣기"
      : "원음 정지");
  source.onpause = source.onplay = sourceLabel;
  source.ontimeupdate = () => {
    if (active && source.currentTime >= active.end) source.pause();
  };
  function forget() {
    stopAudio();
    if (active) URL.revokeObjectURL(active.url);
    active = null;
    source.removeAttribute("src");
    source.load();
    $("#sourceBar").hidden = true;
  }
  function clearDraft() {
    if (url) URL.revokeObjectURL(url);
    url = file = null;
    player.removeAttribute("src");
    player.load();
    $("#soundName").textContent = "음원이나 영상을 선택하거나 끌어오세요";
    $("#soundFile").value = "";
    $("#clip").hidden = true;
  }
  function count() {
    const text = $("#songWords").value.normalize("NFC");
    $("#syllableCount").textContent =
      (text.match(/[가-힣]/gu)?.length || 0) + "음절";
  }
  function open() {
    if (locked() || job) return;
    stop();
    stopAudio();
    show("media");
  }
  function choose(input) {
    if (!input || locked() || job) return;
    open();
    if (!isRecording(input))
      return error("음원이나 영상 파일을 선택해 주세요.");
    if (input.size > 150 * 1024 * 1024)
      return error("150 MB 이하 파일을 선택해 주세요.");
    clearDraft();
    file = input;
    $("#soundName").textContent = file.name;
    player.src = url = URL.createObjectURL(file);
    $("#clip").hidden = false;
    $("#clipFrom").value = "0";
    $("#clipTo").value = "";
    rangeEnd = undefined;
  }
  player.onloadedmetadata = () => {
    if (!file) return;
    if (!Number.isFinite(player.duration) || player.duration > 1200) {
      error("길이를 읽을 수 있는 20분 이내의 파일을 사용해 주세요.");
      return;
    }
    const end = Math.min(maxSeconds, player.duration);
    $("#clipTo").value = Math.floor(end * 100) / 100;
    if (draft) {
      $("#clipFrom").value = draft.start;
      $("#clipTo").value = draft.end;
      draft = null;
    }
  };
  player.onerror = () => {
    if (file)
      error(
        "이 파일을 재생할 수 없습니다. 소리가 포함된 다른 형식으로 시도해 주세요.",
      );
  };
  player.ontimeupdate = () => {
    if (rangeEnd != null && player.currentTime >= rangeEnd) player.pause();
  };
  player.onpause = () => {
    rangeEnd = null;
    $("#rangePlay").textContent = "구간 듣기";
  };
  $("#rangePlay").onclick = async () => {
    try {
      if (!player.paused) {
        player.pause();
        return;
      }
      const [start, end] = range(player);
      rangeEnd = end;
      player.currentTime = start;
      await player.play();
      $("#rangePlay").textContent = "정지";
      error("");
    } catch (e) {
      error(e.message);
    }
  };
  $("#listenSource").onclick = async () => {
    if (!source.paused) {
      source.pause();
      return;
    }
    if (!active) return;
    stop();
    source.currentTime = active.start;
    try {
      await source.play();
    } catch {
      open();
      error("원음을 다시 선택해 주세요.");
    }
  };
  $("#mediaOpen").onclick = open;
  $("#redo").onclick = () => {
    if (!active) return;
    draft = active;
    choose(active.file);
    $("#songWords").value = active.lyrics;
    $("#trackMode").value = active.mode;
    $("#sourceBpm").value = active.bpm || "";
    $("#audioMeter").value = active.meter;
    count();
  };
  $("#songWords").oninput = count;
  $("#soundFile").onchange = (e) => choose(e.target.files[0]);
  function busy(on) {
    $("#mediaActions").hidden = on;
    $("#mediaBusy").hidden = !on;
    for (const e of document.querySelectorAll(
      "#media input,#media select,#media textarea,#rangePlay",
    ))
      e.disabled = on;
    player.controls = !on;
  }
  function cancel() {
    job?.worker?.terminate();
    job = null;
    busy(false);
  }
  $("#abortMedia").onclick = cancel;
  dialog.addEventListener("close", () => {
    stopAudio();
    cancel();
  });
  async function convert(auto) {
    if (job) return;
    const task = (job = {});
    try {
      error("");
      if (!file) throw Error("먼저 음원이나 영상을 선택하세요.");
      if (
        player.readyState < 1 ||
        !Number.isFinite(player.duration) ||
        player.duration > 1200
      )
        throw Error("파일 재생 시간과 형식을 확인해 주세요.");
      const [start, end] = range(player);
      const lyrics = $("#songWords").value,
        bpm = $("#sourceBpm").valueAsNumber;
      syllables(lyrics);
      if (
        $("#sourceBpm").value &&
        (!Number.isInteger(bpm) || bpm < 40 || bpm > 220)
      )
        throw Error("템포는 40~220 BPM으로 지정하세요.");
      const options = {
        lyrics,
        bpm: bpm || 0,
        mode: $("#trackMode").value,
        meter: $("#audioMeter").value,
        title: trimName(file.name),
      };
      stopAudio();
      busy(true);
      report("소리를 읽고 있습니다…");
      const samples = await decode(file, start, end);
      if (job !== task) return;
      const worker = (task.worker = new Worker(__MELODY_WORKER__, {
        type: "module",
      }));
      worker.onmessage = ({ data }) => {
        if (job !== task) return;
        if (data.progress != null) {
          report("멜로디와 가사를 맞추는 중 · " + data.progress + "%");
          return;
        }
        cancel();
        if (data.error) return error(data.error);
        const score = data.score;
        forget();
        replace(score, "AUDIO SCORE");
        active = {
          ...options,
          file,
          start,
          end,
          url: URL.createObjectURL(file),
        };
        source.src = active.url;
        $("#matchInfo").textContent =
          score.bpm +
          " BPM · " +
          score.alignment.syllables +
          "음절 · " +
          score.notes.filter((n) => n.midi).length +
          "음  ·  " +
          (options.bpm ? "직접 지정" : "자동 추정");
        $("#sourceBar").hidden = false;
        dialog.close();
        if (auto) sing();
      };
      worker.onerror = () => {
        if (job === task) {
          cancel();
          error("분석을 완료하지 못했어요. 더 짧은 구간을 시도해 주세요.");
        }
      };
      worker.postMessage({ samples, options }, [samples.buffer]);
    } catch (e) {
      if (job === task) {
        cancel();
        error(e.message);
      }
    }
  }
  $("#makeSheet").onclick = () => convert(false);
  $("#makeSong").onclick = () => convert(true);
  count();
  return { choose, stopAudio, forget };
}
