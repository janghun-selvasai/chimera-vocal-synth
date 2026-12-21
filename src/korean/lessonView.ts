import type { LessonMode } from "./lesson.ts";
import type { Utterance } from "./synthesize.ts";
import { pitchTrack } from "./pitchTrack.ts";

const clues: Record<LessonMode, string> = {
  text: "마지막 음절을 질문처럼 읽으면 어떻게 달라질까요? 아래에서 골라 들어보세요.",
  statement:
    "끝 모음을 골라 의문문과 번갈아 들어 보세요. 음높이와 길이가 함께 변합니다.",
  question:
    "어느 음절부터 높아지나요? 평서문과 끝 모음의 주황색 선을 비교하세요.",
  level:
    "자음은 박자 앞에서 준비하고, 모음은 박자에 맞춰 이어집니다. 받침은 언제 시작될까요?",
  melody:
    "한 음과 박자는 같고 음높이가 달라집니다. 점선은 악보, 주황색은 소리에서 추정한 값입니다.",
  vibrato:
    "선율은 그대로 두고 긴 모음에 떨림을 더했습니다. 마지막 음절을 반복해서 들어 보세요.",
};

export function lessonView(move: (time: number) => void) {
  const unit = document.querySelector<HTMLSelectElement>("#lesson-unit")!;
  const loop = document.querySelector<HTMLInputElement>("#unit-loop")!;
  const byId = (id: string) => document.getElementById(id)!;
  let take: Utterance | undefined;
  let pitch: Float32Array = new Float32Array(0);
  let selected = -1;
  let last = -1;

  function range() {
    const s = take?.lesson?.syllables[selected];
    if (!take || !s) return;
    return {
      start: take.segments[s.first].start,
      end: take.segments[s.last].end,
      repeat: loop.checked,
    };
  }
  function select(mode: LessonMode) {
    for (const button of document.querySelectorAll<HTMLButtonElement>(
      "[data-lesson]",
    ))
      button.setAttribute(
        "aria-pressed",
        String(button.dataset.lesson === mode),
      );
    byId("lesson-clue").textContent = clues[mode];
  }
  function set(next?: Utterance) {
    take = next;
    last = -1;
    const lesson = take?.lesson;
    pitch = take ? pitchTrack(take.samples) : new Float32Array(0);
    byId("syllable-tools").hidden = !lesson;
    byId("note-key").hidden = !lesson?.syllables[0]?.hz;
    byId("hz-read").textContent = byId("pose-read").textContent = "";
    if (!lesson || selected >= lesson.syllables.length) selected = -1;
    if (!lesson) loop.checked = false;
    select(lesson?.mode ?? "text");
    unit.replaceChildren(new Option("전체", "-1"));
    for (const [i, s] of (lesson?.syllables ?? []).entries())
      unit.add(new Option(i + 1 + " · " + s.text, String(i)));
    unit.value = String(selected);
    loop.disabled = selected < 0;
  }
  unit.onchange = () => {
    selected = Number(unit.value);
    loop.disabled = selected < 0;
    if (loop.disabled) loop.checked = false;
    move(range()?.start ?? 0);
  };

  function render(t: number) {
    if (!take?.lesson) return;
    const hz = pitch[Math.round(t * 100)];
    byId("hz-read").textContent = hz ? Math.round(hz) + " Hz" : "—";
    const items = take.lesson.syllables;
    const i = items.findIndex(
      (s) =>
        take!.segments[s.first].start <= t && t < take!.segments[s.last].end,
    );
    const s = items[i];
    const plan = byId("unit-plan"),
      phase = byId("unit-phase");
    if (!s) {
      plan.textContent =
        t < take.segments[0].start
          ? "발화 준비"
          : t >= take.segments.at(-1)!.end
            ? "발화 끝"
            : "구절 사이의 쉼";
      phase.textContent = "";
    } else {
      const vowel = take.segments[s.nucleus];
      if (last !== i) {
        const symbols = take.segments
          .slice(s.first, s.last + 1)
          .map((p) => p.displayIpa ?? p.ipa)
          .join(" ");
        const note = s.hz ? " · 목표 " + Math.round(s.hz) + " Hz" : "";
        plan.textContent =
          i + 1 + "번째 ‘" + s.text + "’ → /" + symbols + "/" + note;
      }
      const part =
        t < vowel.start ? "첫소리 준비" : t < vowel.end ? "모음 유지" : "받침";
      const span = Math.round((vowel.end - vowel.start) * 1000);
      phase.textContent =
        "계획 · " +
        part +
        " · 모음 " +
        span +
        " ms" +
        (s.beat !== undefined ? " · 박 시작 " + s.beat.toFixed(3) + "초" : "");
    }
    last = i;
  }
  return {
    set,
    select,
    render,
    range,
    get pitch() {
      return pitch;
    },
  };
}
