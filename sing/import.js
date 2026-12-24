import { readVector } from "./vector.js";
import { validate } from "./score.js";
const defaults = (file) => ({
  title: file.name.replace(/\.[^.]+$/, ""),
  meter: "4/4",
  bpm: 100,
  notes: [],
  warning: "",
});
export async function readMidi(file) {
  const module = await import("@tonejs/midi");
  const Midi = module.Midi ?? module.default.Midi;
  const midi = new Midi(await file.arrayBuffer()),
    score = defaults(file);
  const track = midi.tracks.find(
    (t) => !t.instrument.percussion && t.notes.length,
  );
  if (!track) throw Error("멜로디 트랙을 찾지 못했어요.");
  score.bpm = Math.round(midi.header.tempos[0]?.bpm || 100);
  score.meter = midi.header.timeSignatures[0]?.timeSignature.join("/") || "4/4";
  score.warning =
    "첫 멜로디 트랙의 가장 높은 음과 첫 템포를 가져왔어요. 가사 편집에서 한글을 입력하세요.";
  const key = midi.header.keySignatures[0];
  if (key)
    score.fifths =
      [
        "Cb",
        "Gb",
        "Db",
        "Ab",
        "Eb",
        "Bb",
        "F",
        "C",
        "G",
        "D",
        "A",
        "E",
        "B",
        "F#",
        "C#",
      ].indexOf(key.key) - 7;
  const ppq = midi.header.ppq;
  let now = 0;
  for (const n of track.notes
    .slice()
    .sort((a, b) => a.ticks - b.ticks || b.midi - a.midi)) {
    if (n.ticks < now) continue;
    if (n.ticks - now >= ppq * 0.1)
      score.notes.push({ midi: 0, beats: (n.ticks - now) / ppq, lyric: "" });
    score.notes.push({
      midi: n.midi,
      beats: n.durationTicks / ppq,
      lyric: "",
    });
    now = n.ticks + n.durationTicks;
  }
  return validate(score);
}
export async function readXml(file) {
  const raw = await file.text();
  if (/<!ENTITY/i.test(raw))
    throw Error("외부 참조가 없는 악보를 사용해 주세요.");
  const xml = new DOMParser().parseFromString(raw, "application/xml");
  const part = xml.querySelector("score-partwise > part");
  if (!part || xml.querySelector("parsererror"))
    throw Error("압축되지 않은 파트별 MusicXML 파일을 사용해 주세요.");
  const score = defaults(file),
    get = (node, sel) => node.querySelector(sel)?.textContent?.trim();
  score.fifths = Number(get(part, "key fifths") || 0);
  score.chords = Array.from(part.querySelectorAll("measure"), (m) => {
    const root = get(m, "harmony root-step");
    const alt = Number(get(m, "harmony root-alter"));
    const kind = get(m, "harmony kind");
    return root
      ? root +
          (alt === -1 ? "b" : alt === 1 ? "#" : "") +
          ({
            minor: "m",
            dominant: "7",
            "minor-seventh": "m7",
            "major-seventh": "maj7",
          }[kind] || "")
      : "";
  });
  score.title = get(xml, "work-title") || score.title;
  score.bpm = Math.round(
    Number(part.querySelector("sound[tempo]")?.getAttribute("tempo")) || 100,
  );
  score.meter = get(part, "time beats")
    ? get(part, "time beats") + "/" + get(part, "time beat-type")
    : score.meter;
  score.warning =
    "첫 파트의 첫 성부를 한 번 읽었어요. 반복과 박자 변화는 생략하며 가사가 없는 음은 반주로 연주합니다.";
  let divisions = 1,
    voice;
  for (const el of part.querySelectorAll("divisions,note")) {
    if (el.localName === "divisions") {
      divisions = Number(el.textContent);
      continue;
    }
    if (el.querySelector("chord,grace")) continue;
    const v = get(el, "voice") || "1";
    voice ??= v;
    if (v !== voice) continue;
    const beats = Number(get(el, "duration")) / divisions;
    const midi = el.querySelector("rest")
      ? 0
      : 12 * (1 + Number(get(el, "octave"))) +
        { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[get(el, "step")] +
        Number(get(el, "alter") || 0);
    const prev = score.notes.at(-1);
    if (prev?.midi === midi && el.querySelector('tie[type="stop"]')) {
      prev.beats += beats;
      continue;
    }
    let lyric =
      get(el, "lyric text") || (el.querySelector("lyric extend") ? "-" : "");
    if (lyric && /^(single|end)$/.test(get(el, "syllabic")) && lyric !== "-")
      lyric += " ";
    score.notes.push({ midi, beats, lyric });
  }
  return validate(score);
}
export async function source(file) {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    const pdf = await import("pdfjs-dist/build/pdf.min.mjs");
    pdf.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.js";
    const task = pdf.getDocument({
      data: await file.arrayBuffer(),
      isEvalSupported: false,
      useWasm: false,
      maxImageSize: 25000000,
    });
    const doc = await task.promise;
    return {
      pages: doc.numPages,
      destroy: () => task.destroy(),
      draw: async (n, ctx) => {
        const page = await doc.getPage(n),
          v = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({
          scale: Math.min(4, 2200 / Math.max(v.width, v.height)),
        });
        ctx.canvas.width = viewport.width;
        ctx.canvas.height = viewport.height;
        await page.render({ canvasContext: ctx, viewport }).promise;
        try {
          return readVector(await page.getOperatorList(), pdf.OPS);
        } catch {
          // Unrecognized glyph encoding: keep this page available as an image.
          return null;
        } finally {
          page.cleanup();
        }
      },
    };
  }
  if (!/^image\/(jpeg|png|webp)$/.test(file.type))
    throw Error("지원하는 파일 형식을 확인하세요.");
  const image = await createImageBitmap(file);
  return {
    pages: 1,
    destroy: () => image.close(),
    draw: async (_, ctx) => {
      const s = Math.min(1, 2200 / Math.max(image.width, image.height));
      const w = (ctx.canvas.width = image.width * s),
        h = (ctx.canvas.height = image.height * s);
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(image, 0, 0, w, h);
    },
  };
}
