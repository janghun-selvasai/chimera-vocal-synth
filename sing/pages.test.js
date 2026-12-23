import test from "node:test";
import assert from "node:assert/strict";
import { PageQueue } from "./pages.js";
import { example, joinPages, validate, seconds } from "./score.js";

test("failed page retries do not resubmit earlier images, and deleting a page preserves order", async () => {
  const q = new PageQueue();
  const seen = [];
  const api = async (_, image) => {
    seen.push(image);
    if (seen.length === 2) throw Error("retry");
    const s = example();
    s.notes[0].lyric = image;
    return s;
  };
  q.pages = ["가", "나", "다"].map((image) => ({ image, hints: [] }));
  const run = () => q.analyze(api, () => {});
  await assert.rejects(run(), /2번째/);
  assert.equal(q.pending, 2);
  q.remove(1);
  q.pages.push({ image: "라" });
  const score = await run();
  assert.deepEqual(seen, ["가", "나", "다", "라"]);
  assert.deepEqual(
    score.notes
      .filter((_, i) => i % example().notes.length === 0)
      .map((n) => n.lyric),
    ["가", "다", "라"],
  );
  score.notes[0].lyric = "마";
  assert.equal((await run()).notes[0].lyric, "가");
  assert.equal(seen.length, 4);
  q.clear();
  assert.equal(q.pages.length, 0);
});
test("stop before sending more images when earlier pages already overflow", async () => {
  const q = new PageQueue();
  const long = example();
  long.notes = Array.from({ length: 100 }, () => ({
    midi: 60,
    beats: 3,
    lyric: "가",
  }));
  q.pages = Array.from({ length: 5 }, () => ({ image: "scan" }));
  let count = 0;
  await assert.rejects(
    q.analyze(
      async () => {
        count++;
        return long;
      },
      () => {},
    ),
    /6분/,
  );
  assert.equal(count, 3);
  assert.equal(q.pending, 2);
});
test("page joins preserve sustained notes, chords and first-page timing without inserting rests", () => {
  const a = example(),
    b = example();
  a.notes = [{ lyric: "가", beats: 8, midi: 55 }];
  a.chords = ["C", "F"];
  b.bpm = 110;
  const joined = joinPages([a, b]);
  assert.equal(joined.bpm, a.bpm);
  assert.ok(joined.warning);
  assert.equal(seconds(joined), (40 * 60) / a.bpm);
  assert.deepEqual(joined.chords.slice(0, 3), ["C", "F", "C"]);
});
test("joined songs can exceed one page's limits but remain bounded after edits", () => {
  const pages = Array.from({ length: 12 }, () => example());
  const s = validate(joinPages(pages));
  assert.ok(s.notes.length > 320 && seconds(s) > 180);
  assert.equal(s.pageCount, 12);
  assert.throws(() => joinPages([...pages, ...pages]), /6분/);
});
