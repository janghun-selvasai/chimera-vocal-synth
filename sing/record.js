import { staff } from "./staff.js";
import { lead } from "./accompaniment.js";
import { widthOf } from "./music.js";

// Chromium records a streaming WebM with no duration. Append just the
// Duration field to its Info element. Never rewrite the open-ended clusters:
// treating the first cluster as a finite parent breaks later audio packets.
export async function fixWebmDuration(blob, ms) {
  const header = new Uint8Array(await blob.slice(0, 256).arrayBuffer());
  const bytes = Array.from(header, (n) => String.fromCharCode(n)).join("");
  // Unknown-size Segment immediately followed by Info, 1ms timecode scale.
  const mark = "\x18\x53\x80\x67\x01" + "\xff".repeat(7) + "\x15\x49\xa9\x66";
  const start = bytes.indexOf(mark);
  if (start < 0) return blob;
  const pos = start + mark.length,
    size = header[pos] - 128;
  const end = pos + 1 + size;
  if (
    size < 7 ||
    size + 11 >= 127 ||
    end >= header.length ||
    !bytes.startsWith("\x2a\xd7\xb1\x83\x0f\x42\x40", pos + 1) ||
    bytes.slice(pos + 1, end).includes("\x44\x89")
  )
    return blob;
  const duration = new Uint8Array(11);
  duration.set([0x44, 0x89, 0x88]);
  new DataView(duration.buffer).setFloat64(3, ms);
  header[pos] += 11;
  return new Blob([header.subarray(0, end), duration, blob.slice(end)], {
    type: blob.type,
  });
}
export function openRecorder(realtime = false) {
  if (!realtime && window.VideoEncoder && window.AudioEncoder)
    return { offline: true };
  if (!window.MediaRecorder || !HTMLCanvasElement.prototype.captureStream)
    throw Error("이 브라우저에서는 영상 녹화를 지원하지 않습니다.");
  const type = [
    "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/mp4",
    "video/webm",
  ].find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw Error("지원되는 영상 녹화 형식이 없습니다.");
  const ctx = new AudioContext({ sampleRate: 48000 });
  const started = ctx.resume();
  return { ctx, started, type, offline: false };
}
async function sheets(score) {
  const host = document.createElement("div");
  host.innerHTML = staff(score);
  const rows = [];
  for (const svg of host.children) {
    const { width, height, x, y } = svg.viewBox.baseVal;
    const events = [...svg.querySelectorAll("[data-at]")].map((g) => ({
      at: +g.dataset.at,
      x: +g.dataset.x - x,
    }));
    for (const rect of svg.querySelectorAll(".highlight"))
      rect.setAttribute("fill", "none");
    svg.setAttribute("width", width * 2);
    svg.setAttribute("height", height * 2);
    const image = new Image();
    const url = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(svg)], {
        type: "image/svg+xml",
      }),
    );
    try {
      image.src = url;
      await image.decode();
      rows.push({ image, events, width, height, y });
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  return rows;
}
export async function record(
  session,
  score,
  samples,
  rate,
  voice,
  frame,
  signal,
  progress,
  offset = 0,
) {
  const c = document.createElement("canvas");
  c.width = 1280;
  c.height = 720;
  const g = c.getContext("2d", { alpha: false });
  const rect = (x, y, w, h, r, color) => {
    g.fillStyle = color;
    g.beginPath();
    g.roundRect(x, y, w, h, r);
    g.fill();
  };
  const label = (s, x, y, size, color, align = "left", max = 720) => {
    g.font = "bold " + size + "px Arial, sans-serif";
    g.textAlign = align;
    g.fillStyle = color;
    g.fillText(s, x, y, max);
  };
  const mouth = document.querySelector("#mouth");
  const rows = await sheets(score);
  signal.throwIfAborted();
  const duration = samples.length / rate;
  const voiceLabel = { male: "성인 남성", female: "성인 여성", child: "아동" }[
    voice
  ];
  // The video starts at zero. The score, vocal tract and beat stay on song time.
  function draw(elapsed) {
    const t = offset + elapsed;
    frame(t);
    const beat = Math.max(0, ((t - lead) * score.bpm) / 60);
    const row =
      rows.findLast((r) => r.events[0].at <= beat + 0.0001) || rows[0];
    const event =
      row.events.findLast((n) => n.at <= beat + 0.0001) || row.events[0];
    const scale = Math.min(752 / row.width, 188 / row.height),
      left = 433 - (row.width * scale) / 2;
    g.fillStyle = "#f2f1fb";
    g.fillRect(0, 0, c.width, c.height);
    label("CHIMERA", 47, 68, 30, "#202036");
    label("SING", 195, 68, 30, "#6244ea");
    label("sing.huny.dev", 1227, 68, 22, "#6a6b82", "right");
    label(score.title, 48, 156, 48, "#202036");
    label(
      voiceLabel + "    /    " + score.meter + "    /    " + score.bpm + " BPM",
      50,
      204,
      21,
      "#696581",
    );
    rect(40, 241, 786, 231, 23, "#fff");
    const py = 355 - (row.height * scale) / 2;
    g.drawImage(row.image, left, py, row.width * scale, row.height * scale);
    g.save();
    g.globalCompositeOperation = "multiply";
    rect(
      left + event.x * scale - 17,
      py + (29 - row.y) * scale,
      34,
      117 * scale,
      9,
      "#ffcbbb",
    );
    g.restore();
    rect(40, 493, 786, 131, 23, "#e6e2ff");
    const read = (s) => document.querySelector(s).textContent;
    label(read("#syllable"), 111, 583, 59, "#5334cd", "center");
    label(read("#target"), 181, 570, 32, "#5334cd");
    const meter = widthOf(score.meter);
    const unit =
      meter === 3 && score.meter === "6/8"
        ? 1.5
        : 4 / Number(score.meter.split("/")[1]);
    const count = Math.round(meter / unit);
    const phase = (beat + (score.pickup ? meter - score.pickup : 0)) % meter;
    for (let i = 0; i < count; i++) {
      const current = Math.floor(phase / unit) === i;
      rect(
        434 + (i * 345) / count,
        549,
        Math.min(62, 300 / count),
        18,
        9,
        current ? "#6141e9" : "#cbc2fa",
      );
    }
    rect(850, 111, 386, 513, 28, "#101f31");
    label("성도 단면", 877, 160, 22, "#daeaff");
    const ratio = Math.min(362 / mouth.width, 352 / mouth.height);
    if (Number.isFinite(ratio))
      g.drawImage(
        mouth,
        1043 - (mouth.width * ratio) / 2,
        348 - (mouth.height * ratio) / 2,
        mouth.width * ratio,
        mouth.height * ratio,
      );
    label("성대 F0", 881, 582, 21, "#acbfd5");
    label(read("#hz"), 1203, 582, 32, "#72e4dc", "right");
    rect(42, 666, 1194, 9, 5, "#dcd9ed");
    rect(42, 666, Math.max(1, (1194 * elapsed) / duration), 9, 5, "#6141e9");
  }
  if (session.offline) {
    const { chooseFormat, exportVideo } = await import("./video.js");
    const format = await chooseFormat(c, rate);
    signal.throwIfAborted();
    if (format)
      return exportVideo(format, c, draw, samples, rate, signal, progress);
    Object.assign(session, openRecorder(true));
  }
  progress(null);
  const { ctx, type, started } = session;
  await started;
  signal.throwIfAborted();
  if (ctx.state !== "running") throw Error("오디오 재생 권한을 확인하세요.");
  draw(0);
  const video = c.captureStream(24),
    dest = ctx.createMediaStreamDestination();
  const source = ctx.createBufferSource();
  source.buffer = ctx.createBuffer(1, samples.length, rate);
  source.buffer.copyToChannel(samples, 0);
  source.connect(dest);
  source.connect(ctx.destination);
  const tracks = [...video.getVideoTracks(), ...dest.stream.getAudioTracks()];
  const mr = new MediaRecorder(new MediaStream(tracks), {
    mimeType: type,
    videoBitsPerSecond: 3200000,
    audioBitsPerSecond: 160000,
  });
  const chunks = [];
  return await new Promise((resolve, reject) => {
    let animation;
    const finish = () => {
      if (mr.state !== "inactive") mr.stop();
    };
    const abort = () => {
      try {
        source.stop();
      } catch {}
      finish();
    };
    signal.addEventListener("abort", abort, { once: true });
    mr.ondataavailable = (e) => {
      if (e.data.size) chunks.push(e.data);
    };
    mr.onstop = async () => {
      cancelAnimationFrame(animation);
      for (const track of tracks) track.stop();
      signal.removeEventListener("abort", abort);
      if (!chunks.length) return reject(Error("녹화된 영상이 없습니다."));
      const blob = new Blob(chunks, { type: mr.mimeType }),
        mp4 = type.startsWith("video/mp4");
      const length =
        1000 * Math.min(ctx.currentTime - start + 0.055, duration + 0.055);
      resolve({
        blob: mp4
          ? blob
          : await fixWebmDuration(blob, length).catch(() => blob),
        ext: mp4 ? "mp4" : "webm",
      });
    };
    mr.onerror = () => reject(Error("영상 저장에 실패했습니다."));
    mr.start(1000);
    const start = ctx.currentTime + 0.055;
    source.onended = finish;
    source.start(start);
    function tick() {
      const t = Math.max(0, ctx.currentTime - start);
      draw(Math.min(duration, t));
      if (mr.state === "recording") animation = requestAnimationFrame(tick);
    }
    tick();
  });
}
