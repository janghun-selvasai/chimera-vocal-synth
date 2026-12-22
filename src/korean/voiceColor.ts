import type { Plan, Gesture } from "../wasm/engine.ts";
import type { BodyName } from "../worklet/protocol.ts";
import { foldLesson, registerShape } from "./foldLesson.ts";
export const colors = {
  mix: [
    "믹스보이스",
    "진성 쪽의 접촉을 서서히 풀고 되돌립니다. 가성 쪽으로 얼마나 이동할지 바꿔 보세요.",
    "접촉을 푸는 정도",
    "서로 다른 두 소리를 섞지 않고 한 성대 모형의 닫힘과 틈을 함께 조절합니다. 중간 설정은 믹스보이스의 한 가지 모사입니다.",
  ],
  nasal: [
    "비성",
    "연구개를 내려 코로 통하는 길을 엽니다. 코로 통하는 면적과 배음의 변화를 비교하세요.",
    "연구개 열림",
    "성대의 목표 진동수는 유지한 채 성도의 옆길을 엽니다. 코로 통하는 면적과 출력 스펙트럼을 함께 보세요.",
  ],
  airy: [
    "숨 섞인 소리",
    "양쪽 성대 사이에 틈을 남깁니다. 성문 기류가 완전히 멈추는 순간이 있는지 살펴보세요.",
    "성대 벌림",
    "1/100 속도에서 성문 면적이 가장 작을 때에도 공기가 흐르는지 확인하세요.",
  ],
  pressed: [
    "눌러 내는 소리",
    "성대 접촉을 강화합니다. 닫혀 있는 시간과 높은 배음의 세기를 비교하세요.",
    "누르는 정도",
    "접촉과 닫힘을 함께 바꾸는 모형입니다. 같은 음에서도 성대가 열리는 시간과 출력 스펙트럼이 달라집니다.",
  ],
  vibrato: [
    "비브라토",
    "중간 구간에서만 음높이를 주기적으로 흔듭니다. 폭과 속도를 따로 바꿔 보세요.",
    "떨림의 폭",
    "음높이가 오르내리는 주기를 살펴보세요. 한 주기의 길이는 초당 떨림 횟수의 역수입니다.",
  ],
};
export type Color = keyof typeof colors;
export const isColor = (mode: string): mode is Color =>
  Object.hasOwn(colors, mode);

export function colorPlan(
  plan: Plan,
  body: BodyName,
  mode: Color,
  amount: number,
  attack: number,
) {
  foldLesson(plan, body, false, attack);
  const mix = mode === "mix";
  // Use the same sustained target on either side of a single manipulation.
  // The first and last windows are controls, including in the baseline render.
  const begin = 1.52,
    fade = 0.29,
    end = 2.7;
  function add(
    t0: number,
    t1: number,
    rampIn: number,
    rampOut: number,
    targets: Gesture["targets"],
    strength = 1,
  ) {
    plan.gestures.push({
      label: mode,
      t0,
      t1,
      rampIn,
      rampOut,
      strength,
      targets,
    });
  }
  if (mode === "pressed") {
    add(0.16, begin, 0.05, fade, { abduction: 0.036 }, 2);
    add(
      begin + fade,
      end - fade,
      fade,
      fade,
      { abduction: 0.036 * (1 - amount) },
      2,
    );
    add(end, 3.7, fade, 0.05, { abduction: 0.036 }, 2);
  }
  if (mix) {
    add(0.16, begin, 0.05, fade, { press: 0.84 });
    add(end, end + 0.95, fade, 0.05, { press: 0.84 });
    add(begin + fade, end - fade, fade, fade, { press: 0.84 * (1 - amount) });
  }
  const effect: Record<Color, Gesture["targets"]> = {
    mix: { abduction: (body === "male" ? 0.102 : 0.038) * amount },
    nasal: { velum: amount },
    airy: { abduction: 0.16 * amount },
    pressed: { press: amount },
    vibrato: { vibrato: amount * 80 },
  };
  if (amount > 0)
    add(
      begin + fade,
      end - fade,
      fade,
      fade,
      effect[mode],
      mode === "vibrato" ? 0.05 : 2,
    );
  return plan;
}
export const colorTension =
  (amount: number, pressed = false) =>
  (time: number) =>
    0.5 + amount * (registerShape(time) - 0.5) * (pressed ? -1.25 : 1);
