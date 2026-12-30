// A game controller for the whole page. The left stick moves a hand over the screen that presses and drags like a mouse, the cross jumps from button to button, the right stick is the camera.
import { create } from "zustand";
import { leave as leavePlay, playInput, steerPlayCamera, toggleFly, usePlay } from "../jeebes/play";
import { handClear, handGo, handLook, handTurn, useHand } from "./hand";
import { get, pauseAssembly, rotate, set, travel, view } from "./store";
import { play } from "./sound";

export type Make = "xbox" | "ps" | "switch";
interface Pad { here: boolean; on: boolean; make: Make; name: string; x: number; y: number; down: boolean; over: boolean; speed: number; look: number; invert: boolean; rumble: boolean; hints: boolean;
  /** What the page asks for with buttons of its own: words for a box, or one of a list. */
  typing: HTMLInputElement | HTMLTextAreaElement | null; choosing: HTMLSelectElement | null; help: boolean }
const KEY = "brickforge-pad", kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } })();
export const usePad = create<Pad>(() => ({ here: false, on: false, make: "xbox", name: "", x: innerWidth / 2, y: innerHeight / 2, down: false, over: false, speed: kept.speed ?? 1, look: kept.look ?? 1, invert: kept.invert ?? false, rumble: kept.rumble ?? true, hints: kept.hints ?? true, typing: null, choosing: null, help: false }));
usePad.subscribe((s, o) => { if (s.speed !== o.speed || s.look !== o.look || s.invert !== o.invert || s.rumble !== o.rumble || s.hints !== o.hints) localStorage.setItem(KEY, JSON.stringify({ speed: s.speed, look: s.look, invert: s.invert, rumble: s.rumble, hints: s.hints })); if (s.on !== o.on) document.documentElement.classList.toggle("pad", s.on); });

const ME = 99, HOT = 'button:not(:disabled), a[href], input:not([type=hidden]):not(:disabled), select:not(:disabled), textarea, summary, label.switch, [role=button]';
const maker = (id: string): Make => (/054c|dualshock|dualsense|playstation|wireless controller/i.test(id) ? "ps" : /057e|nintendo|joy-?con|pro controller/i.test(id) ? "switch" : "xbox");
const dead = (v: number) => (Math.abs(v) < 0.16 ? 0 : (Math.sign(v) * (Math.abs(v) - 0.16)) / 0.84), curve = (v: number) => Math.sign(v) * Math.abs(v) ** 1.7;

// ---- the hand on the screen, as a mouse of its own
let caught: Element | null = null, pressed: Element | null = null, from = { x: 0, y: 0 }, far = 0, lit: Element | null = null, slide: HTMLInputElement | null = null;
function lend() {                                             // a browser only lets a real pointer be held on to; this one is held here
  const P = Element.prototype, take = P.setPointerCapture, drop = P.releasePointerCapture, has = P.hasPointerCapture;
  P.setPointerCapture = function (id) { if (id === ME) caught = this; else take.call(this, id); };
  P.releasePointerCapture = function (id) { if (id === ME) { if (caught === this) caught = null; } else drop.call(this, id); };
  P.hasPointerCapture = function (id) { return id === ME ? caught === this : has.call(this, id); };
}
const at = () => { const { x, y } = usePad.getState(); return { x, y }; };
const beneath = () => { const { x, y } = at(); return document.elementFromPoint(x, y); };
function send(type: "pointerdown" | "pointermove" | "pointerup", to: Element) {
  const { x, y } = at(), o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, screenX: x, screenY: y, button: type === "pointermove" ? -1 : 0, buttons: usePad.getState().down ? 1 : 0, view: window };
  to.dispatchEvent(new PointerEvent(type, { ...o, pointerId: ME, pointerType: "mouse", isPrimary: true })); to.dispatchEvent(new MouseEvent(type.replace("pointer", "mouse"), { ...o, button: 0 }));
}
function shine() {
  const e = beneath()?.closest(HOT) ?? null; if (e === lit) return;
  lit?.classList.remove("padover"); lit?.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerId: ME, pointerType: "mouse" })); lit = e; e?.classList.add("padover"); e?.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerId: ME, pointerType: "mouse" })); usePad.setState({ over: !!e });
}
function moveTo(x: number, y: number) {
  usePad.setState({ x: Math.min(innerWidth - 2, Math.max(2, x)), y: Math.min(innerHeight - 2, Math.max(2, y)) }); far = Math.max(far, Math.hypot(at().x - from.x, at().y - from.y));
  if (slide) return drag(slide);
  const to = caught ?? beneath(); if (to) send("pointermove", to); if (!usePad.getState().down) shine();
}
/** Sets what is in a box the way typing does, so that the page hears it. */
export function fill(e: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, v: string) { const P = e instanceof HTMLSelectElement ? HTMLSelectElement.prototype : e instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(P, "value")!.set!.call(e, v); e.dispatchEvent(new Event("input", { bubbles: true })); e.dispatchEvent(new Event("change", { bubbles: true })); }
const range = (e: HTMLInputElement) => ({ lo: +(e.min || 0), hi: +(e.max || 100), step: e.step === "any" || !e.step ? 0 : +e.step });
function put(e: HTMLInputElement, v: number) { const { lo, hi, step } = range(e), n = Math.min(hi, Math.max(lo, step ? lo + Math.round((v - lo) / step) * step : v)); fill(e, String(+n.toFixed(6))); }
function drag(e: HTMLInputElement) { const r = e.getBoundingClientRect(), { lo, hi } = range(e); put(e, lo + Math.min(1, Math.max(0, (at().x - r.left) / r.width)) * (hi - lo)); }
function nudge(e: HTMLInputElement, by: number) { const { lo, hi, step } = range(e); put(e, +e.value + by * Math.max(step, (hi - lo) / 20)); }
function press() {
  const e = beneath(); if (!e) return; usePad.setState({ down: true }); from = at(); far = 0; pressed = e;
  if (e instanceof HTMLInputElement && e.type === "range") { slide = e; drag(e); return; }
  send("pointerdown", e);
}
function release() {
  if (!usePad.getState().down) return; const to = caught ?? beneath(), start = pressed; usePad.setState({ down: false }); pressed = null; if (slide) { slide = null; return; }
  if (to) send("pointerup", to); caught = null;
  const end = beneath(), one = start && end ? (start.contains(end) ? start : end.contains(start) ? end : null) : null;
  if (!one || (far > 14 && !one.closest(HOT))) return;
  const e = start as HTMLElement, box = e.closest("input, textarea, select");
  if (box instanceof HTMLSelectElement) usePad.setState({ choosing: box }); else if (box instanceof HTMLTextAreaElement || (box instanceof HTMLInputElement && /^(text|search|number|url|email|password|)$/.test(box.type))) usePad.setState({ typing: box }); else e.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, clientX: at().x, clientY: at().y, detail: 1, view: window }));
  setTimeout(shine, 60);
}

// ---- from button to button
/** Only what lies on top can be reached. */
const top = (): ParentNode => [".padkeys", ".padlist", ".padhelp", "dialog[open]", ".gamemenu", ".floormap"].map((q) => document.querySelector(q)).find(Boolean) ?? document;
const middle = (r: DOMRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
function scroller(e: Element | null, sideways = false): HTMLElement | null { for (let p = e; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (sideways ? p.scrollWidth > p.clientWidth + 4 && /auto|scroll/.test(s.overflowX) : p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(s.overflowY)) return p as HTMLElement; } return null; }
function reachable(e: Element) {
  const r = e.getBoundingClientRect(); if (r.width < 4 || r.height < 4 || !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  if (e instanceof HTMLInputElement && e.type === "checkbox" && e.closest("label.switch")) return false;
  const m = middle(r), hit = m.x > 0 && m.y > 0 && m.x < innerWidth && m.y < innerHeight ? document.elementFromPoint(m.x, m.y) : null;
  if (hit && (e.contains(hit) || hit.contains(e) && hit.closest(HOT) === e)) return true;
  const s = scroller(e.parentElement) ?? scroller(e.parentElement, true); if (!s) return false;             // out of sight in a list that can be scrolled
  const b = s.getBoundingClientRect(); return m.x < b.left || m.x > b.right || m.y < b.top || m.y > b.bottom;
}
function jump(dx: number, dy: number) {
  const all = [...top().querySelectorAll(HOT)].filter(reachable), now = lit && all.includes(lit) ? lit : null, a = now ? now.getBoundingClientRect() : new DOMRect(at().x, at().y, 0, 0), m = middle(a); let best: Element | null = null, least = Infinity;
  for (const e of all) {
    if (e === now) continue; const r = e.getBoundingClientRect(), c = middle(r), ahead = dx ? (dx > 0 ? r.left - a.right : a.left - r.right) : dy > 0 ? r.top - a.bottom : a.top - r.bottom, on = dx ? (c.x - m.x) * dx : (c.y - m.y) * dy;
    if (on < 6 || ahead < -Math.min(dx ? r.width : r.height, dx ? a.width || 1 : a.height || 1) * 0.6) continue;
    const off = dx ? Math.max(0, r.top - a.bottom, a.top - r.bottom) : Math.max(0, r.left - a.right, a.left - r.right), skew = Math.abs(dx ? c.y - m.y : c.x - m.x), d = Math.max(0, ahead) + off * 3.2 + skew * 0.35; if (d < least) { least = d; best = e; }
  }
  if (!best) return; best.scrollIntoView({ block: "nearest", inline: "nearest" }); const c = middle(best.getBoundingClientRect()); play("tap"); moveTo(c.x, c.y); if (best instanceof HTMLElement && !(best instanceof HTMLInputElement && best.type === "text")) shine();
}

// ---- the buttons
const escape = (to: EventTarget) => to.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
export function goBack() {
  const s = usePad.getState(); if (s.typing || s.choosing || s.help) return usePad.setState({ typing: null, choosing: null, help: false });
  if (document.querySelector(".gamemenu, .floormap")) return void escape(document.body);
  const d = document.querySelector<HTMLDialogElement>("dialog[open]"); if (d) { const x = d.querySelector<HTMLElement>('[aria-label^="Close"], [title^="Close"], [aria-label^="Cancel"]'); if (x) x.click(); else escape(d); return; }
  (window as unknown as { back(): boolean }).back();
}
const free = () => !document.querySelector(".padkeys, .padlist, .padhelp, dialog[open], .gamemenu, .floormap");
const menu = () => { if (get().opening) set({ opening: false }); else if (get().menu) set({ menu: false, menuPage: null }); else set({ menu: true }); };
type Act = () => void;
function act(k: number): Act | null {
  const s = get(), h = useHand.getState(), p = usePad.getState();
  if (p.typing) { const own = { 2: "back", 3: "space", 9: "done", 5: "shift" }[k]; if (own) return () => dispatchEvent(new CustomEvent("padkey", { detail: own })); }
  switch (k) {
    case 1: return goBack; case 9: return menu; case 8: return () => usePad.setState({ help: !p.help });
  }
  if (!free() || s.opening) return null;
  if (h.on) return ({ 2: handGo, 3: () => set({ explode: s.explode > 0 ? 0 : 0.6 }), 4: () => handTurn(-1), 5: () => handTurn(1), 10: handLook, 11: handClear } as Record<number, Act>)[k] ?? null;
  return ({ 2: () => (s.assembly ? pauseAssembly() : s.carrying || s.picked.size ? rotate() : s.moving ? set({ rolling: !s.rolling }) : set({ playing: !s.playing, step: s.playing ? s.step : (s.step ?? 1) })), 3: () => set({ explode: s.explode > 0 ? 0 : 1 }),
    4: () => void travel(s.scene?.parent ?? null), 5: () => void travel(s.scene?.redo ?? null), 10: () => view.it?.frameSelected(), 11: () => set((x) => ({ left: !x.left, ...(innerWidth <= 900 ? { right: false } : {}) })) } as Record<number, Act>)[k] ?? null;
}

// ---- reading it
let raf = 0, last = 0, was: boolean[] = [], again: Record<number, number> = {}, panned = false;
export function rumble(strong: number, ms: number) { const s = usePad.getState(); if (!s.on || !s.rumble) return; for (const g of navigator.getGamepads()) void (g?.vibrationActuator as GamepadHapticActuator | undefined)?.playEffect?.("dual-rumble", { duration: ms, strongMagnitude: strong, weakMagnitude: strong }).catch(() => {}); }
/** The buttons of the quest without a hand on the screen: the cross goes from one to the next, and the one that is lit gets pressed. */
function quest(by: number) {
  const all = [...document.querySelectorAll<HTMLButtonElement>(":is(.qstart, .qpanel) button:not(:disabled)")]; if (!all.length) return;
  const now = all.findIndex((e) => e.classList.contains("padover")); if (!by) { all[Math.max(0, now)].click(); return; }
  const to = all[now < 0 ? (by > 0 ? 0 : all.length - 1) : (now + by + all.length) % all.length]; all[now]?.classList.remove("padover"); to.classList.add("padover"); to.scrollIntoView({ block: "nearest" }); play("tap");
}
function look(now: number) {
  raf = requestAnimationFrame(look); const dt = Math.min(0.05, (now - last) / 1000); last = now; if (document.hidden) return;
  const g = [...navigator.getGamepads()].find((x) => x?.connected && x.buttons.length > 9); if (!g) return;
  const ax = g.axes.map(dead), down = g.buttons.map((b) => b.pressed || b.value > 0.5), s = usePad.getState(); let lx = ax[0] ?? 0, ly = ax[1] ?? 0; const rx = ax[2] ?? 0, ry = ax[3] ?? 0;
  if (!s.on) { if (!down.some(Boolean) && !lx && !ly && !rx && !ry) return; wake(g); was = down; return; }          // the first touch only wakes it
  const swap = s.make === "switch" && g.mapping !== "standard", hit = (k: number) => down[k] && !was[k], up = (k: number) => !down[k] && was[k];
  const A = swap ? 1 : 0, B = swap ? 0 : 1;
  if (usePlay.getState().on) {
    playInput.padX = lx ? curve(lx) : 0;
    playInput.padY = ly ? -curve(ly) : 0;
    if (rx || ry) steerPlayCamera(curve(rx) * dt * 2.6 * s.look, curve(ry) * dt * 2 * s.look * (s.invert ? -1 : 1));
    playInput.padJump = !!down[A];
    playInput.padDown = !!down[B];
    if (hit(12) || hit(14)) quest(-1); if (hit(13) || hit(15)) quest(1); if (hit(2)) quest(0);
    if (hit(3)) toggleFly();
    if (hit(9)) leavePlay();
    was = down;
    return;
  }
  if (lx || ly) { const r = Math.min(1, Math.hypot(lx, ly)), pull = r ** 1.7 / Math.hypot(lx, ly); lx *= pull; ly *= pull; const v = 1050 * s.speed * (s.over && !s.down ? 0.55 : 1) * dt; moveTo(s.x + lx * v, s.y + ly * v); }
  if (hit(A)) press(); if (up(A)) release();
  // The right stick turns the build, or scrolls the list under the hand. With the left shoulder held it slides the picture.
  const over = beneath(), list = scroller(over) ?? (over?.closest(".tray, .strip") as HTMLElement | null), canvas = !!over?.closest(".center") && free() && !over.closest(".handbar, .bottom, .tools");
  if (rx || ry) { if (canvas || !list) { if (down[4]) panned = true; view.it?.steer(curve(rx) * dt * 2.6 * s.look, curve(ry) * dt * 2 * s.look * (s.invert ? -1 : 1), 0, down[4]); } else { list.scrollTop += curve(ry) * 1100 * dt; list.scrollLeft += curve(rx || (list.scrollHeight <= list.clientHeight + 4 ? ry : 0)) * 1100 * dt; shine(); } }
  const zoom = (g.buttons[7]?.value ?? 0) - (g.buttons[6]?.value ?? 0); if (Math.abs(zoom) > 0.06 && free()) view.it?.steer(0, 0, zoom * dt * 1.5, false);
  for (const k of [2, 3, 5, 8, 9, 10, 11, B]) if (hit(k)) { const f = act(k === B ? 1 : k); if (f) { f(); play("tap"); setTimeout(shine, 80); } }
  if (hit(4)) panned = false; if (up(4) && !panned) act(4)?.();
  for (const [k, dx, dy] of [[12, 0, -1], [13, 0, 1], [14, -1, 0], [15, 1, 0]] as const) { if (!down[k]) { delete again[k]; continue; } if (again[k] !== undefined && now < again[k]) continue; again[k] = now + (again[k] === undefined ? 330 : 95); if (dx && lit instanceof HTMLInputElement && lit.type === "range") nudge(lit, dx); else jump(dx, dy); }
  was = down;
}
function wake(g: Gamepad) { usePad.setState({ here: true, on: true, make: maker(g.id), name: g.id.replace(/\s*\(.*$/, "").trim() || "Controller", x: usePad.getState().x || innerWidth / 2, y: usePad.getState().y || innerHeight / 2 }); (document.activeElement as HTMLElement | null)?.blur?.(); shine(); }
function rest() { playInput.padX = 0; playInput.padY = 0; playInput.padJump = false; playInput.padDown = false; if (!usePad.getState().on) return; if (usePad.getState().down) release(); lit?.classList.remove("padover"); lit = null; usePad.setState({ on: false, typing: null, choosing: null }); }

/** Listens for controllers for as long as the page is open. Whoever takes the mouse or the screen again gets that back at once. */
export function wirePad() {
  lend();
  const come = (e: GamepadEvent) => { if (e.gamepad.buttons.length < 10) return; wake(e.gamepad); rumble(0.5, 160); play("snap"); cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(look); };
  const go = () => { if ([...navigator.getGamepads()].some((g) => g?.connected && g.buttons.length > 9)) return; cancelAnimationFrame(raf); rest(); usePad.setState({ here: false, help: false }); };
  let sum = 0; const real = (e: PointerEvent) => { if (!e.isTrusted) return; if (e.type === "pointerdown" || (sum += Math.abs(e.movementX) + Math.abs(e.movementY)) > 24) { sum = 0; rest(); } };
  const shake = (e: Event) => { const n = (e as CustomEvent<number>).detail; rumble(Math.min(1, 0.25 + n / 60), n * 3); };
  addEventListener("gamepadconnected", come); addEventListener("gamepaddisconnected", go); addEventListener("pointerdown", real, true); addEventListener("pointermove", real, true); addEventListener("buzz", shake);
  return () => { cancelAnimationFrame(raf); removeEventListener("gamepadconnected", come); removeEventListener("gamepaddisconnected", go); removeEventListener("pointerdown", real, true); removeEventListener("pointermove", real, true); removeEventListener("buzz", shake); };
}
