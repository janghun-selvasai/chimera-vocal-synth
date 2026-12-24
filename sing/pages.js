import { vectorScore } from "./vector.js";
import { readMidi, readXml, source } from "./import.js";
import { staffHints } from "./optical.js";
import { validate, joinPages } from "./score.js";

const limit = 20;
async function raster(doc, number, name) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const vector = await doc.draw(number, ctx);
  const hints = vector ? null : staffHints(ctx);
  const image = await new Promise((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.93),
  );
  canvas.width = canvas.height = 0;
  if (!image || image.size > 4000000)
    throw Error("더 작은 이미지를 선택해 주세요.");
  return {
    name: doc.pages > 1 ? name + " · " + number + "쪽" : name,
    ...(vector ? { vector } : { image, hints }),
    preview: URL.createObjectURL(image),
  };
}
export class PageQueue {
  pages = [];
  get pending() {
    return this.pages.filter((p) => !p.score && !p.vector).length;
  }
  remove(i) {
    const [p] = this.pages.splice(i, 1);
    if (p.preview) URL.revokeObjectURL(p.preview);
  }
  clear() {
    while (this.pages.length) this.remove(this.pages.length - 1);
  }
  async add(file, update) {
    const { name } = file;
    if (file.size > 16 * 1024 * 1024)
      throw Error("16 MB 이하의 파일을 선택해 주세요.");
    if (this.pages.length >= limit)
      throw Error("최대 " + limit + "장까지 추가할 수 있어요.");
    if (/\.(musicxml|xml|mid|midi)$/i.test(name)) {
      const midi = /\.midi?$/i.test(name);
      const score = await (midi ? readMidi : readXml)(file);
      this.pages.push({ name, score, format: midi ? "MIDI" : "MusicXML" });
      update();
      return;
    }
    const doc = await source(file);
    try {
      if (this.pages.length + doc.pages > limit)
        throw Error("한 번에 최대 " + limit + "장이에요. PDF를 나눠 주세요.");
      for (let i = 1; i <= doc.pages; i++) {
        this.pages.push(await raster(doc, i, name));
        update();
      }
    } finally {
      await doc.destroy();
    }
  }
  async analyze(api, update) {
    // Stop as soon as the known pages already exceed the song limit.
    // Later images should not incur analysis charges in that case.
    let merged;
    const accepted = [];
    for (let i = 0; i < this.pages.length; i++) {
      const p = this.pages[i];
      if (p.vector) {
        const group = [p.vector];
        while (this.pages[i + 1]?.vector) group.push(this.pages[++i].vector);
        accepted.push(vectorScore(group));
        merged = joinPages(accepted);
        continue;
      }
      if (!p.score) {
        update(i);
        try {
          p.score = validate(
            await api("analyze", p.image, {
              "X-Staff": JSON.stringify(p.hints),
            }),
          );
          delete p.hints;
          delete p.image;
        } catch (e) {
          throw Error(i + 1 + "번째 악보 · " + e.message);
        }
      }
      accepted.push(p.score);
      merged = joinPages(accepted);
    }
    return merged;
  }
}
