// Acts he strings together by himself when nobody is there to think one up: on the road, or when the studio is busy.
import { pick, rnd, type Step, type Whim } from "./life";

const THINGS = ["42511c01", "90397", "6014b", "3829c01", "3001", "3039", "3022", "3957"], COLORS = [4, 14, 25, 27, 322, 1, 2, 15], turn = () => rnd(-0.4, 3);
const ONE: (() => Step[])[] = [
  () => Array.from({ length: Math.floor(rnd(3, 7)) }, () => ({ do: "pose", armR: turn(), armL: turn(), legR: rnd(-0.8, 0.9), legL: rnd(-0.8, 0.9), lean: rnd(-0.25, 0.3), roll: rnd(-0.25, 0.25), head: rnd(-0.9, 0.9), secs: rnd(0.16, 0.4) })),
  () => [{ do: "face", mouth: "smirk" }, { do: "flip", times: Math.floor(rnd(1, 4)), high: rnd(50, 90) }, { do: "face", mouth: "grin" }],
  () => [{ do: "grab", thing: pick(THINGS), color: pick(COLORS) }, { do: "spin", times: 2 }, { do: "hop", high: 40 }, { do: "throw" }],
  () => [{ do: "juggle", times: Math.floor(rnd(3, 7)), color: pick(COLORS) }],
  () => [{ do: "slide", to: rnd(-1, 1), secs: 0.4 }, { do: "spin", times: 1 }, { do: "slide", to: rnd(-1, 1), secs: 0.4 }],
  () => [{ do: "walk", to: rnd(-1, 1) }, { do: "face", mouth: "wow" }, { do: "puff", color: pick(COLORS) }, { do: "hop", high: rnd(20, 60) }],
];
export function strung(): Whim {
  const steps: Step[] = []; for (let k = Math.floor(rnd(3, 6)); k > 0; k--) steps.push(...pick(ONE)());
  if (Math.random() < 0.5) steps.push({ do: "portal" }); if (Math.random() < 0.6) steps.push({ do: "ride", ride: pick(["skate", "surf", "bike", "car"]) });
  return { title: "", steps };
}
