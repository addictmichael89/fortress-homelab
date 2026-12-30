// Play mode: walk and fly around the build as Jeebes, with keyboard, touch or game controller.
import { create } from "zustand";
import { cancelCarry, get, set, useStudio, view } from "../lib/store";
import { leaveHand, useHand } from "../lib/hand";
import { registerCityPlayLeave } from "../lib/city";
import type { Dweller } from "./dweller";
import type { Look } from "./figure";
import { questGo, questWalker, stopQuest, useQuest } from "./quest";
import { Walker } from "./walker";

export interface At { x: number; y: number; z: number }
interface PlayState {
  on: boolean;
  fly: boolean;
  at: At;
  speed: number;
  enter: () => void;
  leave: () => void;
  toggleFly: () => void;
}

export interface JeebesBridge {
  dweller: () => Dweller | null;
  quiet: () => void;
  closePanel: () => void;
  look: () => Look;
  high: () => number;
  wardrobe: () => Promise<Look>;
}

let bridge: JeebesBridge = {
  dweller: () => null,
  quiet: () => {},
  closePanel: () => {},
  look: () => ({ hat: "62810", hatColor: 308, skin: 14, torso: 1, arms: 1, hips: 0, legs: 1, shirt: "builder", beard: "stubble", chin: "", beardColor: 308, glasses: "none", marks: [], pierce: [], inkFace: "none", inkRight: "none", inkLeft: "none", inkChest: "none", worn: "", wornColor: 4, held: "", heldColor: 15 }),
  high: () => 132,
  wardrobe: async () => bridge.look(),
};

export function bindJeebes(b: JeebesBridge) {
  bridge = b;
}

export const playInput = {
  stickX: 0,
  stickY: 0,
  padX: 0,
  padY: 0,
  touchJump: false,
  touchDown: false,
  padJump: false,
  padDown: false,
  keys: new Set<string>(),
};

let active: Walker | null = null;
let stopListeners: (() => void) | null = null;

function clearInputs() {
  playInput.stickX = 0;
  playInput.stickY = 0;
  playInput.padX = 0;
  playInput.padY = 0;
  playInput.touchJump = false;
  playInput.touchDown = false;
  playInput.padJump = false;
  playInput.padDown = false;
  playInput.keys.clear();
}

export function steerPlayCamera(dx: number, dy: number, zoom = 0) {
  active?.steer(dx, dy, zoom);
}

export function enter() {
  if (usePlay.getState().on) return;
  const v = view.it;
  if (!v) return;
  if (useHand.getState().on) leaveHand();
  if (get().carrying) cancelCarry();
  set({ menu: false, dialog: null, picked: new Set(), gizmo: false, left: false, right: false, brush: null });
  bridge.closePanel();
  bridge.quiet();
  clearInputs();

  document.body.classList.add("playing");
  v.playing = true;
  v.setLit(true);                                   // he walks far from the build: the whole map is lit while he does
  const dweller = bridge.dweller();
  const walker = new Walker(v, dweller, bridge, (at, speed) => {
    usePlay.setState({ at, speed });
  }, (fly) => {
    usePlay.setState({ fly });
  });
  active = walker;
  questWalker(walker);
  v.cast.add(walker);
  usePlay.setState({ on: true, fly: false, at: { ...walker.pos }, speed: 0 });
  v.touch(true);

  const el = v.lens.el;
  const pointers = new Map<number, { x: number; y: number; right: boolean; type: string }>();
  let pinchDist = 0;

  const isTyping = (e: EventTarget | null) =>
    e instanceof Element && !!e.closest("input:not([type=range]):not([type=checkbox]), textarea, select, [contenteditable]");

  const onKeyDown = (e: KeyboardEvent) => {
    if (!usePlay.getState().on) return;
    if (isTyping(e.target) || isTyping(document.activeElement)) return;
    const k = e.key.toLowerCase();
    if (k === "escape") { e.preventDefault(); if (useQuest.getState().stage !== "off") stopQuest(); else leave(); return; }
    if (e.metaKey || e.altKey) return;
    if (k === "f" && !e.repeat && !e.ctrlKey) { e.preventDefault(); toggleFly(); return; }
    if (k === "e" && !e.repeat && !e.ctrlKey) { e.preventDefault(); questGo(); return; }
    if (k === "control" || (!e.ctrlKey && ["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", " ", "c"].includes(k))) {
      if ([" ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) e.preventDefault();
      playInput.keys.add(k);
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    playInput.keys.delete(e.key.toLowerCase());
  };
  const onBlur = () => clearInputs();

  const onPointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0 && e.button !== 2) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, right: e.clientX >= innerWidth * 0.45, type: e.pointerType });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
  };
  const onPointerMove = (e: PointerEvent) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchDist > 0) walker.steer(0, 0, (d - pinchDist) * 0.008);
      pinchDist = d;
    } else if (pointers.size === 1 && (p.type !== "touch" || p.right)) {
      walker.steer(dx * 0.007, dy * 0.006, 0);
    }
  };
  const onPointerUp = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
  };
  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    walker.steer(0, 0, -e.deltaY * 0.0014);
  };

  addEventListener("keydown", onKeyDown, true);
  addEventListener("keyup", onKeyUp, true);
  addEventListener("blur", onBlur);
  el.addEventListener("pointerdown", onPointerDown);
  addEventListener("pointermove", onPointerMove);
  addEventListener("pointerup", onPointerUp);
  addEventListener("pointercancel", onPointerUp);
  el.addEventListener("wheel", onWheel, { passive: false });

  stopListeners = () => {
    removeEventListener("keydown", onKeyDown, true);
    removeEventListener("keyup", onKeyUp, true);
    removeEventListener("blur", onBlur);
    el.removeEventListener("pointerdown", onPointerDown);
    removeEventListener("pointermove", onPointerMove);
    removeEventListener("pointerup", onPointerUp);
    removeEventListener("pointercancel", onPointerUp);
    el.removeEventListener("wheel", onWheel);
  };
}

export function leave() {
  if (!usePlay.getState().on) return;
  stopListeners?.();
  stopListeners = null;
  clearInputs();
  document.body.classList.remove("playing");
  questWalker(null);
  const v = view.it;
  if (active && v) {
    v.cast.delete(active);
    active.close();
  }
  active = null;
  if (v) { v.playing = false; v.setLit(v.isCity || get().lit); }
  usePlay.setState({ on: false, fly: false, speed: 0 });
  v?.touch(true);
}

registerCityPlayLeave(() => {
  if (usePlay.getState().on) leave();
});

export function toggleFly() {
  if (!usePlay.getState().on) return;
  const fly = !usePlay.getState().fly;
  usePlay.setState({ fly });
  active?.setFly(fly);
}

export const usePlay = create<PlayState>(() => ({
  on: false,
  fly: false,
  at: { x: 0, y: 0, z: 0 },
  speed: 0,
  enter,
  leave,
  toggleFly,
}));

// Leaving automatically if another build is opened so colliders never go stale.
useStudio.subscribe((s, o) => {
  if (usePlay.getState().on && s.scene?.project.project_id !== o.scene?.project.project_id) leave();
});
