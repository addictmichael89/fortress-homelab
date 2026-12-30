// What Jeebes says, on a LEGO plate: studs on top, and small bricks as a stair down to him. It never lies over him.
import { useLayoutEffect, type CSSProperties, type RefObject } from "react";
import { cx } from "../ui/bits";

export interface Rect { l: number; t: number; r: number; b: number }
export type Side = "up" | "right" | "left" | "down";
/** talk: words. cry: a shout. think: a thought on round studs. */
export type Mood = "talk" | "cry" | "think";
export interface Seat { side: Side; x: number; y: number; wide: number; tip: number }

const AIR = 24;                                         // between him and the plate: room for the little bricks
const WIDTHS = [310, 250, 200, 156, 120];
const meets = (a: Rect, b: Rect) => Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)) * Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
const hold = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Finds a seat for the plate. `tall(w)` is how high it gets at that width. `him` is all of him with his arms up; `room` is where nothing else is in the way.
 *  null: there is no place that leaves him free. */
export function seat(him: Rect, room: Rect, tall: (wide: number) => number, now: Side | null): Seat | null {
  const cx = (him.l + him.r) / 2, face = him.t + (him.b - him.t) * 0.22, order: Side[] = ["up", "right", "left", "down"];
  if (him.r < him.l || him.b < room.t || him.t > room.b || him.r < room.l || him.l > room.r) return null;       // he is out of the picture
  if (room.r - him.r < him.l - room.l) { order[1] = "left"; order[2] = "right"; }
  if (now) order.sort((a, b) => Number(b === now) - Number(a === now));                                         // it does not jump about while it still fits
  for (const w of WIDTHS) {
    const wide = Math.min(w, (room.r - room.l) * (room.r - room.l < 420 ? 0.66 : 1)), h = tall(wide);
    for (const side of order) {
      let l = cx - wide / 2, t = him.t - AIR - h;
      if (side === "down") t = him.b + AIR;
      if (side === "right") { l = him.r + AIR; t = face - h * 0.4; }
      if (side === "left") { l = him.l - AIR - wide; t = face - h * 0.4; }
      const upright = side === "up" || side === "down";
      if (upright) l = hold(l, room.l, room.r - wide); else t = hold(t, room.t, room.b - h);
      const box = { l, t, r: l + wide, b: t + h };
      if (box.l < room.l - 1 || box.r > room.r + 1 || box.t < room.t - 1 || box.b > room.b + 1 || meets(box, him)) continue;
      return { side, x: l, y: t, wide, tip: upright ? hold(cx - l, 26, wide - 26) : hold(face - t, 20, Math.max(20, h - 20)) };
    }
  }
  return null;
}

/** Puts the plate where it belongs. Called for every frame, as he hardly ever stands still. */
export function sit(el: HTMLElement, him: Rect, room: Rect) {
  const kept = el as HTMLElement & { sizes?: Map<number, number>; said?: string };
  if (kept.said !== el.textContent) { kept.said = el.textContent ?? ""; kept.sizes = new Map(); }
  const tall = (w: number) => { let h = kept.sizes!.get(w); if (h === undefined) { el.style.width = "max-content"; el.style.maxWidth = `${w}px`; h = el.offsetHeight; kept.sizes!.set(w, h); kept.sizes!.set(-w, el.offsetWidth); } return h; };
  const wide = (w: number) => { tall(w); return kept.sizes!.get(-w)!; };
  // Short words make a small plate: it is measured first, so that it stands right above his head.
  const s = seat(him, room, tall, (el.dataset.side as Side) || null);
  el.toggleAttribute("data-nowhere", !s);
  if (!s) return;
  const real = wide(s.wide), cx = (him.l + him.r) / 2, upright = s.side === "up" || s.side === "down";
  const x = s.side === "left" ? s.x + s.wide - real : s.side === "right" ? s.x : hold(cx - real / 2, room.l, room.r - real);
  el.style.width = "max-content"; el.style.maxWidth = `${s.wide}px`; el.dataset.side = s.side;
  el.style.transform = `translate(${x}px, ${s.y}px)`; el.style.setProperty("--tip", `${upright ? hold(cx - x, 22, Math.max(22, real - 22)) : s.tip}px`);
}

export function Bubble({ says, mood, on, box }: { says: string; mood: Mood; on: boolean; box: RefObject<HTMLDivElement | null> }) {
  useLayoutEffect(() => { const el = box.current; if (el) delete el.dataset.side; }, [says, box]);           // new words may sit somewhere else
  const words = says.split(" ").filter(Boolean);
  return (
    <div className={cx("jsays", mood, on && says && "on")} ref={box} role="status" aria-live="polite">
      {on && says && (
        <div className="saying" key={says}>
          <i className="studs" /><p aria-label={says}>{words.map((w, k) => <span key={k} aria-hidden style={{ "--k": Math.min(k, 40) } as CSSProperties}>{w} </span>)}</p><i className="stair"><b /><b /><b /></i>
        </div>
      )}
    </div>
  );
}
