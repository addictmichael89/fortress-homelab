// Building a kit yourself, from the first brick to the last. How far you are is kept per build.
import { create } from "zustand";
import { Hand, type Hold } from "../viewport/hand";
import { api } from "./api";
import { play } from "./sound";
import { celebrate, get, set, stopAssembly, toast, useStudio, view } from "./store";

interface Mine extends Hold { on: boolean; loading: boolean; all: number; next: string[]; clear: boolean; flow: boolean }
const NONE: Mine = { on: false, loading: false, held: null, ready: false, missing: [], near: false, laid: 0, all: 0, next: [], clear: false, flow: false };
export const useHand = create<Mine>(() => NONE);
const KEY = "brickforge-hand", KEPT = 30, TRAY = 14;
type Book = Record<string, { rev: string; laid: string[] }>;
const book = (): Book => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };
function keep(pid: string, rev: string, laid: string[] | null) { const all = book(); delete all[pid]; if (laid?.length) all[pid] = { rev, laid }; localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-KEPT)))); }
/** How many bricks of this build were put on by hand before. */
export const begun = (pid?: string, rev?: string) => { const b = pid ? book()[pid] : undefined; return b && b.rev === rev ? b.laid.length : 0; };

let hand: Hand | null = null, turn = 0;
export async function startHand(fresh = false) {
  const s = get(), pid = s.scene?.project.project_id, v = view.it; if (!pid || !v || useHand.getState().loading) return;
  leaveHand(); if (s.assembly) stopAssembly(); const mine = ++turn;
  useHand.setState({ ...NONE, on: true, loading: true, flow: useHand.getState().flow });
  set({ step: null, playing: false, steering: false, explode: 0, picked: new Set(), gizmo: false, mode: "pbr", left: false, right: false, hidden: new Set() });
  try {
    const plan = await api.buildOrder(pid), every = s.scene!.bricks.map((b) => b.id); while (mine === turn && (get().loading || !v.has(every))) await new Promise((r) => setTimeout(r, 100));
    if (mine !== turn || get().scene?.rev !== plan.rev) { if (mine === turn) leaveHand(); return; }
    const was = book()[pid], known = new Set(plan.order), laid = new Set(!fresh && was?.rev === plan.rev && was.laid.length < plan.order.length ? was.laid.filter((x) => known.has(x)) : []);
    let count = laid.size;
    const h: Hand = new Hand(v, plan, laid, (now) => {
      const more = now.laid > count; if (now.laid !== count) { count = now.laid; keep(pid, plan.rev, [...laid]); }
      useHand.setState({ ...now, next: h.next(TRAY) });
      if (now.laid === plan.order.length) { keep(pid, plan.rev, null); setTimeout(() => { if (hand !== h) return; leaveHand(); v.frameAll(); toast("Every brick is in. You built it!"); celebrate(); }, 350); }
      else if (more && useHand.getState().flow) setTimeout(() => { if (hand === h && !h.held) h.take(h.next(1)[0]); }, 260);
    }, (n) => play(n));
    hand = h; useHand.setState({ all: plan.order.length, loading: false }); const long = await h.begin();
    v.watchTable(); setTimeout(() => { if (hand === h && h.held) h.look(false); }, long * 1000);
  } catch (e) { toast((e as Error).message, true); if (mine === turn) leaveHand(); }
}
export function leaveHand() { turn++; const h = hand; hand = null; h?.end(); useHand.setState({ ...NONE, flow: useHand.getState().flow }); }
export const takeBrick = (id: string | null) => hand?.take(id);
/** The one button for everything: takes the next brick, or puts the one in the hand where it goes. */
export function handGo() { const h = hand; if (!h) return; if (!h.held) h.take(h.next(1)[0]); else h.place(true); }
export function handTurn(by: number) { const h = hand; if (!h) return; const row = h.next(TRAY), at = h.held ? row.indexOf(h.held.b.id) : by > 0 ? -1 : 0, to = row[(at + by + row.length) % row.length]; if (to && to !== h.held?.b.id) h.take(to); }
export const handUndo = () => hand?.undo();
export const handLook = () => hand?.look(true);
export function handClear() { if (hand) { hand.clear = !hand.clear; useHand.setState({ clear: hand.clear }); view.it?.touch(true); } }
export const handFlow = () => { const flow = !useHand.getState().flow; useHand.setState({ flow }); if (flow && hand && !hand.held) hand.take(hand.next(1)[0]); };
// Another build, or a change of this one, ends it. What was done is kept.
useStudio.subscribe((s, o) => { if (useHand.getState().on && (s.scene?.rev !== o.scene?.rev || s.scene?.project.project_id !== o.scene?.project.project_id)) leaveHand(); });
