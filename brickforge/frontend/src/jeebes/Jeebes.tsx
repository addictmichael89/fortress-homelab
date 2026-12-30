// Jeebes on the table: who he is now, what he says, and the panel where everything about him can be changed.
import { Eye, Hammer, Map as MapIcon, MessageCircle, Palette, Power, Ruler, Send, Shirt as ShirtIcon, SlidersHorizontal, Volume2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api } from "../lib/api";
import { desk, play, useSound } from "../lib/sound";
import { silly } from "../lib/silly";
import { brick, heed, hire, useStudio, view } from "../lib/store";
import { cx, Slider } from "../ui/bits";
import { Drone } from "./drone";
import { Dweller } from "./dweller";
import { dressedAs, FIRST, type Look, type Shown } from "./figure";
import { type Area, areasOf, keepAreas } from "./floor";
import { Foreman, Giant, type Zone } from "./giant";
import { type Act, ACTS, BEAT, type Life, type Whim, type World } from "./life";
import { TRAVEL } from "../lib/where";
import { Bubble, sit } from "./Bubble";
import { bindJeebes, usePlay } from "./play";
import { strung } from "./whims";
import { FloorMap } from "./FloorMap";
import * as THREE from "three";

/** `high`: how big he is, 132 is as he comes. `builds`: he puts the big builds together himself, `big` times the size that suits the build. `areas`: the places drawn for him on this build's table. */
interface Home { on: boolean; high: number; builds: boolean; big: number; shown: Shown; areas: Area[]; mapping: boolean; helper: Helper; moves: boolean; voice: boolean; chatty: boolean; bubbles: boolean; look: Look; panel: Tab | null; says: string }
type Tab = "talk" | "place";
export type Helper = "drone" | "none";
const KEY = "brickforge-jeebes", calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const kept = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Home>; } catch { return {}; } })();
export const useJeebes = create<Home>(() => ({ on: kept.on ?? true, high: kept.high ?? 132, builds: kept.builds ?? true, big: kept.big ?? 1, areas: [], mapping: false, helper: kept.helper ?? "drone", shown: kept.shown ?? "whole", moves: kept.moves ?? !calm, voice: kept.voice ?? true, bubbles: kept.bubbles ?? true, chatty: kept.chatty ?? true, look: FIRST, panel: null, says: "" }));
useJeebes.subscribe((s) => localStorage.setItem(KEY, JSON.stringify({ on: s.on, high: s.high, builds: s.builds, big: s.big, helper: s.helper, shown: s.shown, moves: s.moves, voice: s.voice, chatty: s.chatty, bubbles: s.bubbles })));
const get = useJeebes.getState, set = useJeebes.setState;

let life: Life | null = null, small: Dweller | null = null, giant: Foreman | null = null, spokeAt = -1e9, turn = 0, seenAt = performance.now();
const said: string[] = [];
const SAYS_ANYWAY = new Set(["begin", "hello", "poked", "order", "lost", "drive", "proud", "dress", "sleep", "back", "finished", "held", "dropped", "dream", "whim", "shaken", "eased", "gaveup", "toofast"]);
interface Line { text: string; wav: ArrayBuffer | null }
/** Thinks a line up and, when he may be heard, records it. */
async function compose(act: string, note = "", heard = ""): Promise<Line | null> {
  const { text, sound } = await api.jeebesLine({ act, heard, note, down: useStudio.getState().assembly?.down, all: useStudio.getState().assembly?.all, pid: useStudio.getState().scene?.project.project_id ?? null, before: said });
  if (!text) return null;
  const wav = get().voice && useSound.getState().fx && navigator.userActivation?.hasBeenActive && sound !== null ? await (sound ? fetch(sound) : fetch("/api/jeebes/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) })).then((r) => (r.status === 200 ? r.arrayBuffer() : null)).catch(() => null) : null;
  return { text, wav };
}
// What he shouts at a giant hand has to come at once, so it is thought up before it is needed. Each line is used one time.
const RANTS = { shaken: "Your pocket money, a rubber duck and other secret things are falling out of your pockets.", eased: "The giant has slowed down at last.", gaveup: "The giant has shaken you for a long time and will not stop.", toofast: "You are flying through the air far too fast." } as const;
const stock = new Map<string, Line>(); let brewing = false;
async function brew() {
  if (brewing) return; brewing = true;
  try { for (const [act, note] of Object.entries(RANTS)) if (!stock.has(act) && get().on && get().chatty) { const l = await compose(act, note); if (l && !l.wav && get().voice) l.wav = await fetch("/api/jeebes/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: l.text }) }).then((r) => (r.status === 200 ? r.arrayBuffer() : null)).catch(() => null); if (l) stock.set(act, l); } } catch { /* later */ } finally { brewing = false; }
}
/** Says a line that lies ready, at once, even over his own cry. False when there is none yet or he is in the middle of another one. */
function rant(act: string): boolean {
  if (!get().chatty) return false;
  if (!stock.has(act)) { void brew(); return false; }
  if (get().says && !CRIES.includes(get().says)) return false;
  quiet(); spokeAt = -1e9; void speak(act).then(() => brew()); return true;
}
/** One line at a time. When nobody has touched the page for ten minutes he goes on quietly, for nobody. */
async function speak(act: string, note = "", heard = "") {
  const now = performance.now(), own = !heard && act !== "order" && act !== "lost";
  if (own && (!get().chatty || now - seenAt > 600_000 || now - spokeAt < (SAYS_ANYWAY.has(act) ? 7_000 : 28_000))) return;
  spokeAt = now; thinking = false; const mine = ++turn;
  try {
    const kept = heard ? undefined : stock.get(act); stock.delete(act);
    const l = kept ?? await compose(act, note, heard);
    if (!l || mine !== turn) return;
    const { text, wav } = l;
    said.push(text); if (said.length > 12) said.shift();
    const long = Math.max(2.2, text.split(" ").length * 0.34);
    set({ says: text }); spokeAt = performance.now();
    const on = () => mine === turn; if (wav) await aloud(wav, on); else await silently(text, long, on);
    if (mine === turn) { await new Promise((r) => setTimeout(r, 1300)); if (mine === turn) set({ says: "" }); }
  } catch { /* no words, no line */ } finally { if (mine === turn && life) life.talking = null; }
}
/** His mouth follows the sound: how loud it is opens it, how bright it is shapes it. */
async function aloud(wav: ArrayBuffer, on: () => boolean) {
  const c = desk(), src = c.createBufferSource(), ear = c.createAnalyser(), vol = c.createGain(), bins = new Uint8Array(256), wave = new Uint8Array(512);
  src.buffer = await c.decodeAudioData(wav); ear.fftSize = 512; ear.smoothingTimeConstant = 0.3; vol.gain.value = Math.min(1, 0.35 + useSound.getState().fx);
  src.connect(ear).connect(vol).connect(c.destination); hush = () => { try { src.stop(); } catch { /* over already */ } };
  if (!on()) return;
  const listen = setInterval(() => {
    if (!on()) return;
    ear.getByteFrequencyData(bins); ear.getByteTimeDomainData(wave);
    let sum = 0, all = 1, up = 0; for (const v of wave) sum += (v - 128) ** 2; for (let k = 2; k < 90; k++) { all += bins[k]; up += bins[k] * k; }
    if (life) life.talking = { loud: Math.min(1, Math.sqrt(sum / wave.length) / 34), bright: Math.min(1, up / all / 40) };
  }, 1000 * BEAT);
  await new Promise<void>((done) => { src.onended = () => done(); src.start(); }); clearInterval(listen);
}
async function silently(text: string, long: number, on: () => boolean) {
  const vowels = text.toLowerCase().match(/[aeiou]|[^aeiou]/g) ?? [];
  for (let t = 0; t < long && life && on(); t += BEAT) { const ch = vowels[Math.floor((t / long) * vowels.length)] ?? " "; life.talking = /[aeiou]/.test(ch) ? { loud: ch === "a" ? 0.7 : 0.45, bright: "ei".includes(ch) ? 0.7 : 0.25 } : { loud: 0.05, bright: 0.4 }; await new Promise((r) => setTimeout(r, 1000 * BEAT)); }
}
let hush = () => {}, carried = false;
let thinking = false;
function quiet() { thinking = false; turn++; hush(); set({ says: "" }); if (life) life.talking = null; }

/** What you say to him: something to do is done, anything else is answered. */
export function tell(text: string) {
  const t = text.toLowerCase().replace(/^\s*(hey|yo|ok|okay)?[ ,]*jeebes[ ,!.]*/, "").trim();
  seenAt = performance.now();
  const did = heed(t) ?? (/^((can|could|will) you |please |now )*build it\b/.test(t) ? heed("build it") : null);
  if (did) { if (did !== "apart" && !get().builds) void speak("begin", "", text); return; }
  const wish = t.match(/^(?:can you |could you |please |i want you to |now )*(?:build|make|create)\s+(?:me |us |yourself )?(.{2,})$/);
  if (wish && !/\b(joke|noise|face)\b/.test(wish[1])) { quiet(); life?.order(wish[1].replace(/[?.! ]+$/, "").replace(/ please$/, "")); return; }
  const act = ([["dance", /\bdanc/], ["tv", /\btv\b|television/], ["line", /portals\b|\bride through/], ["deck", /tech ?deck|finger ?board/], ["rc", /\brc\b|remote|\bdrift/], ["whim", /whatever|something (crazy|random|funny|cool|new)|surprise me|go wild|freestyle|be free/], ["portal", /portal/], ["bike", /\bbike|bicycle/], ["skate", /skate/], ["surf", /\bsurf/], ["sleep", /\bsleep|\bnap\b/], ["teach", /\bteach|\bclass\b/], ["joke", /\bjoke/], ["jump", /\bjump/], ["mind", /\bmind\b.*\b(build|power)|with your mind/], ["own", /build something/], ["show", /show me the (next )?brick/]] as [Act, RegExp][]).find(([, r]) => r.test(t))?.[0];
  if (act) { quiet(); spokeAt = -1e9; life?.ask(act); return; }
  void speak("poked", "", text);
}
let saving = 0;
let closet: Promise<Look> | null = null;
/** What he wears, once asked for. */
export const wardrobe = () => (closet ??= api.jeebes().catch(() => ({})).then((worn) => { const look = dressedAs(worn as Partial<Look>); set({ look }); return look; }));
export function wear(change: Partial<Look>) {
  const look = { ...get().look, ...change };
  set({ look }); void giant?.him.equip(look); void (get().moves && !giant ? small?.him.equip(look) : small?.him.dress(look))?.then(() => view.it?.touch());
  clearTimeout(saving); saving = window.setTimeout(() => void api.dress(look).catch(() => {}), 500);
}
bindJeebes({
  dweller: () => (giant ? null : small),
  quiet,
  closePanel: () => set({ panel: null, mapping: false }),
  look: () => get().look,
  high: () => get().high,
  wardrobe,
});

// ---- cries: his own voice, recorded once by the studio, and played faster and louder the rougher it gets
const CRIES = ["Whoa...", "Ohhh, easy...", "Hooo boy.", "Whoa, whoa, whoa!", "Hey! Hey! Hey!", "Woooah!", "Aaaaahhh!", "Waaaaah!", "Noooooo!"], cries = new Map<number, Promise<AudioBuffer | null>>();
const cry = (n: number) => { let c = cries.get(n); if (!c) { c = TRAVEL ? Promise.resolve(null) : fetch(`/api/jeebes/cry/${n}`).then(async (r) => (r.status === 200 ? desk().decodeAudioData(await r.arrayBuffer()) : null)).catch(() => null); cries.set(n, c); void c.then((b) => { if (!b) cries.delete(n); }); } return c; };
let lastCry = -1, crying = 0;
async function yell(rough: number) {
  if (get().says || !get().chatty) return;
  const row = rough > 0.6 ? 6 : rough > 0.3 ? 3 : 0; let n; do n = row + Math.floor(Math.random() * 3); while (n === lastCry); lastCry = n;
  const mine = turn, heard = get().voice && useSound.getState().fx && navigator.userActivation?.hasBeenActive ? await Promise.race([cry(n), new Promise<null>((r) => setTimeout(() => r(null), 250))]) : null;
  if (mine !== turn || get().says) return;
  const me = ++crying; set({ says: CRIES[n] }); if (life) life.talking = { loud: 0.45 + rough * 0.55, bright: 0.2 };
  let long = 0.9; if (heard) { const c = desk(), src = c.createBufferSource(), vol = c.createGain(); src.buffer = heard; src.playbackRate.value = 0.92 + rough * 0.3; vol.gain.value = Math.min(1, (0.35 + useSound.getState().fx) * (0.5 + rough * 0.6)); src.connect(vol).connect(c.destination); src.start(); hush = () => { try { src.stop(); } catch { /* over already */ } }; long = heard.duration / src.playbackRate.value; }
  await new Promise((r) => setTimeout(r, Math.min(2600, long * 1000))); if (me === crying && mine === turn) { if (life) life.talking = null; if (get().says === CRIES[n]) set({ says: "" }); }
}

/** The next act he makes up. One is thought of ahead; while that is not ready he never stands and waits, but strings one together himself. */
let ahead: Promise<Whim> | null = null, dreamt = -1e9;
function ponder() { if (ahead || performance.now() - dreamt < 120_000) return; dreamt = performance.now(); const mine = (ahead = api.jeebesWhim()); mine.catch(() => { if (ahead === mine) ahead = null; }); }
async function madeUp(): Promise<Whim> {
  const got = ahead && (await Promise.race([ahead.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 400))]));
  if (got) ahead = null; ponder();
  return got && got.steps.length > 3 ? got : strung();
}

const world: World = {
  yell: (rough) => void yell(rough), rant,
  home: () => {},
  say: (act, note) => void speak(act, note), toy: (wish) => api.jeebesToy(wish), whim: madeUp, sound: (n) => { if (get().chatty || get().voice) play(n); }, building: () => !!useStudio.getState().assembly,
  think: () => { if (life && !life.talking && !get().says.length || thinking) { thinking = true; set({ says: silly() }); } }, thought: () => { if (thinking) { thinking = false; set({ says: "" }); } },
  next: () => { const id = useStudio.getState().assembly?.ids[0], b = id ? brick(id) : null; return b ? { ldraw: b.ldraw, color: b.color, name: b.name } : null; },
};
// ---------------------------------------------------------------- who puts the build together
let helper: Drone | null = null, shift = 0, halted = false;
/** The build stands still while he is off his feet, and goes on when he is back at work. Whoever had paused it himself finds it paused. */
function halt() { const a = useStudio.getState().assembly; if (a && !a.paused) { halted = true; useStudio.setState({ assembly: { ...a, paused: true } }); } }
function resume() { if (!halted || giant?.loose) return; halted = false; const a = useStudio.getState().assembly; if (a?.paused) useStudio.setState({ assembly: { ...a, paused: false } }); }
/** The part of the picture that nothing lies over. */
function zone(): Zone {
  const el = view.it!.lens.el, w = el.clientWidth, h = el.clientHeight, foot = el.closest("main, .center, .view")?.querySelector<HTMLElement>(".bottom") ?? document.querySelector<HTMLElement>(".bottom");
  const low = foot && foot.offsetHeight > 4 ? Math.min(h, foot.getBoundingClientRect().top - el.getBoundingClientRect().top) - 4 : h - 8;
  return { l: 10, t: 70, r: w - 10, b: low };
}
const wanted = (): "jeebes" | Helper => { const s = get(); return calm ? "none" : s.on && s.moves && s.builds && s.shown === "whole" ? "jeebes" : s.helper; };
const tempo = () => useStudio.getState().tempo, sofar = () => useStudio.getState().assembly ?? { down: 0, all: 1 };
/** Sends in who should be building now. The build goes on: what the last one held is taken over. */
async function relieve(who: "jeebes" | Helper | null) {
  const v = view.it, mine = ++shift, old = giant, spare = helper;
  if (!v) return;
  if (who === "jeebes") {
    if (old) { if (old.loose) halt(); else old.stop(); v.worker = old; return; }
    const floor = new THREE.Group(), him = new Giant(floor);
    await wardrobe(); await him.dress(get().look);
    if (mine !== shift) { him.close(); return; }
    const boss = new Foreman(him, world, v, () => get().big, () => !!useStudio.getState().assembly?.paused, tempo, sofar, zone, () => oust(boss), () => get().areas);
    small?.vanish(); v.add(floor); giant = life = boss; v.cast.add(boss); quiet(); set({ panel: null });
    if (!spare) v.worker = boss;
    void boss.enter().then(async () => { await steady(boss); if (giant !== boss) return; if (helper) await oust(boss); spokeAt = -1e9; void speak("begin"); });
    return;
  }
  if (who === "drone") { if (!spare) await fetchDrone(v, mine); else v.worker = spare; }
  else v.worker = null;
  if (who !== "drone" && spare) { helper = null; void spare.leave().then(() => { v.cast.delete(spare); spare.close(); }); }
  if (old) void dismiss(old);
}
async function fetchDrone(v: NonNullable<typeof view.it>, mine: number) {
  const d = new Drone(v, tempo, sofar);
  try { await d.make(); } catch { d.close(); if (mine === shift) v.worker = null; return; }
  if (mine !== shift) { d.close(); return; }
  helper = d; v.add(d.body); v.cast.add(d); v.worker = d; void d.enter();
}
/** Jeebes wants his job back. */
async function oust(boss: Foreman) {
  const d = helper, v = view.it;
  if (!v || giant !== boss) return;
  const out = () => { if (!d || helper !== d || giant !== boss) return; helper = null; if (useStudio.getState().assembly) v.worker = boss; void d.thrown(boss.him.floor.position).then(() => { v.cast.delete(d); d.close(); }); };
  if (d) await boss.kick(out).catch(() => {}).finally(out);
  if (giant === boss && useStudio.getState().assembly) v.worker = boss;
}
async function dismiss(boss: Foreman) {
  const v = view.it; if (giant === boss) { giant = null; life = small; resume(); }
  quiet(); const spot = boss.where;
  await boss.leave(); boss.stop(); v?.cast.delete(boss); if (!giant) { small?.arrive(get().areas.length ? undefined : spot); if (!get().moves) small?.still(); } boss.him.floor.removeFromParent(); boss.him.close(); v?.touch(true);
}
const steady = async (boss: Foreman) => { while (boss.loose && giant === boss) await new Promise((r) => setTimeout(r, 120)); };
hire({
  come: () => relieve(wanted()), go: () => { void (async () => { const mine = shift; if (giant) await steady(giant); if (mine === shift && !useStudio.getState().assembly) void relieve(null); })(); },
  done: async () => { const boss = giant, mine = shift; if (!boss) { setTimeout(() => { if (mine === shift) void relieve(null); }, 1500); return; } spokeAt = -1e9; void speak("finished"); await steady(boss); if (helper) await oust(boss); await boss.bow(); if (mine === shift) void relieve(null); },
});
// Turned on or off, or given another place while something is being built: the build itself never notices.
useJeebes.subscribe((a, b) => { if (useStudio.getState().assembly && (a.on !== b.on || a.moves !== b.moves || a.builds !== b.builds || a.shown !== b.shown || a.helper !== b.helper)) void relieve(wanted()); if (a.big !== b.big) giant?.size(); if (a.high !== b.high || a.areas !== b.areas) { small?.size(); view.it?.touch(true); } });

export function Jeebes() {
  const s = useJeebes(), ready = useStudio((x) => !x.opening && x.settled && x.looks.size > 0), loading = useStudio((x) => !!x.loading), pid = useStudio((x) => x.scene?.project.project_id ?? ""), place = useRef<HTMLDivElement>(null), him = useRef<HTMLButtonElement>(null), words = useRef<HTMLDivElement>(null);
  const live = ready && s.on, here = useRef(pid); here.current = pid;
  useEffect(() => set({ areas: areasOf(pid), mapping: false }), [pid]);
  // Another build on the table: he makes way while it is moulded, and drops in beside it.
  useEffect(() => { if (loading) small?.vanish(); else if (small && !giant && !useStudio.getState().assembly) { small.arrive(); if (!get().moves) small.still(); } }, [loading, pid]);
  useEffect(() => {
    const v = view.it;
    if (!live || !place.current || !v) return;
    const room = place.current.parentElement!, foot = room.querySelector<HTMLElement>(".bottom"), floor = new THREE.Group(), body = new Giant(floor);
    const l = new Dweller(body, world, v, () => get().high / 132, () => get().areas, zone);
    l.vanish(); v.add(floor); small = l; if (!giant) life = l; body.shown = get().shown;
    const fit = () => { const base = foot && foot.offsetHeight > 4 ? room.clientHeight - foot.offsetTop + 4 : 6; room.style.setProperty("--jbase", `${base}px`); room.style.setProperty("--jtop", `${base + 118}px`); };
    const eyes = new ResizeObserver(fit); eyes.observe(room); if (foot) eyes.observe(foot); fit();
    let raf = 0, open = true;
    const frame = () => {
      raf = requestAnimationFrame(frame); const b = him.current, who = giant ?? small;
      if (!b || document.hidden || usePlay.getState().on) return;
      const there = !!who?.him.floor.visible && !get().mapping; b.style.visibility = there ? "" : "hidden"; if (words.current) words.current.style.visibility = there ? "" : "hidden";
      if (!there) return;
      const at = who.him.on(v.lens.camera, v.lens.el), low = room.clientHeight;
      b.style.transform = `translate(${at.x - at.wide / 2}px, ${at.top + at.tall - low}px)`; b.style.width = `${at.wide}px`; b.style.height = `${at.tall}px`;
      speech(); clear();
    };
    // What he says never lies over him. The bars and the buttons at the side keep their place too.
    const speech = () => {
      const w = words.current, foot = room.parentElement?.querySelector<HTMLElement>(".bottom"), top = room.getBoundingClientRect().top;
      if (!w || !get().says || !get().bubbles) return;
      const under = foot && foot.offsetHeight > 4 ? foot.getBoundingClientRect().top - top : room.clientHeight;
      sit(w, (giant ?? small)!.him.outline(v.lens.camera, v.lens.el), { l: 8, t: 72, r: room.clientWidth - 64, b: under - 8 });
    };
    // While he talks, the little bricks in the corner make way for him and for his words.
    const clear = () => {
      const talks = !!get().says && get().bubbles, mine = talks ? [him.current, words.current].map((e) => e!.getBoundingClientRect()) : [];
      for (const c of room.querySelectorAll(".corner, .coming")) { const r = c.getBoundingClientRect(); c.toggleAttribute("data-aside", mine.some((m) => m.left < r.right && m.right > r.left && m.top < r.bottom && m.bottom > r.top)); }
    };
    void wardrobe().then(async () => { await body.dress(get().look); if (!open) return; v.cast.add(l); if (giant || useStudio.getState().loading) return; l.arrive(); if (!get().moves) { l.still(); body.move(0); v.touch(); } });
    const off = useJeebes.subscribe((a, b) => {
      if (a.shown !== b.shown) { body.shown = a.shown; l.still(); if (a.moves) l.wake(); body.move(0); v.touch(); }
      if (a.moves !== b.moves) { if (a.moves) l.wake(); else { l.still(); body.move(0); v.touch(); } }
      if (a.voice !== b.voice && !a.voice) hush();
    });
    // He watches the big build too: when its last brick is in, he has something to say.
    const watch = useStudio.subscribe((a, b) => {
      if (a.scene?.project.project_id !== b.scene?.project.project_id) { said.length = 0; quiet(); }       // another build, another subject
      if (b.assembly && !a.assembly && b.assembly.down >= b.assembly.all - 6) { if (giant) return; spokeAt = -1e9; void speak("finished"); l.ask("dance"); } });
    const early = setInterval(() => { if (!document.hidden && performance.now() - seenAt < 300_000 && navigator.userActivation?.hasBeenActive) void brew(); }, 20_000);
    const seen = () => { seenAt = performance.now(); }; addEventListener("pointerdown", seen, true); addEventListener("keydown", seen, true);
    raf = requestAnimationFrame(frame);
    return () => { open = false; clearInterval(early); cancelAnimationFrame(raf); off(); watch(); eyes.disconnect(); removeEventListener("pointerdown", seen, true); removeEventListener("keydown", seen, true); quiet(); v.cast.delete(l); l.close(); v.touch(); if (life === l) life = null; if (small === l) small = null; };
  }, [live]);
  if (!ready) return null;
  const flip = <button className={cx("jcall", "power", s.on && "lit")} title={s.on ? "Jeebes off" : "Jeebes on"} aria-label={s.on ? "Turn Jeebes off" : "Turn Jeebes on"} aria-pressed={s.on} onClick={() => { play(s.on ? "drop" : "boing"); set({ on: !s.on, panel: null, mapping: false }); }}><Power size={20} /></button>;
  if (!s.on) return flip;
  // He can be picked up. He hangs from the finger until he is let go, and then he falls.
  const take = (e: React.PointerEvent<HTMLButtonElement>) => {
    const who = life, el = e.currentTarget, from = { x: e.clientX, y: e.clientY }; let up = false;
    if (!who || !s.moves || s.shown !== "whole" || e.button) return;
    el.setPointerCapture(e.pointerId); carried = false;
    const at = (m: PointerEvent) => { const r = view.it!.lens.el.getBoundingClientRect(); who.hold({ x: m.clientX - r.left, y: m.clientY - r.top }); for (const c of m.getCoalescedEvents?.().length ? m.getCoalescedEvents() : [m]) who.feelHand(c.clientX, c.clientY); };
    const move = (m: PointerEvent) => {
      if (!up && Math.hypot(m.clientX - from.x, m.clientY - from.y) < 9) return;
      if (!up) { up = carried = true; seenAt = performance.now(); set({ panel: null }); quiet(); who.grab(); void brew(); for (let n = 0; n < CRIES.length; n++) void cry(n); if (who === giant) halt(); }
      at(m);
    };
    const end = () => { el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", end); el.removeEventListener("pointercancel", end); if (up) void who.drop().then(resume); };
    el.addEventListener("pointermove", move); el.addEventListener("pointerup", end); el.addEventListener("pointercancel", end);
  };
  const touch = () => {
    if (carried) { carried = false; return; }
    if (s.panel) return set({ panel: null });
    set({ panel: "talk" }); if (s.moves && !giant) void life?.poke();
  };
  return (
    <>
      <div className={cx("jeebes", loading && "away")} ref={place}>
        <button className="him" ref={him} aria-label="Jeebes" onPointerDown={take} onClick={touch} />
        <Bubble says={s.says} mood={thinking ? "think" : CRIES.includes(s.says) ? "cry" : "talk"} on={s.bubbles} box={words} />
      </div>
      {s.mapping && <FloorMap />}
      {flip}
      <button className={cx("jcall", s.panel && "on")} title="Jeebes: talk, looks, size and place" aria-label="Jeebes' menu" onClick={() => { play("tap"); set({ panel: s.panel ? null : "place" }); }}><SlidersHorizontal size={20} /></button>
      {s.panel && <Panel tab={s.panel} />}
    </>
  );
}

export const Chips = <T extends string>({ all, now, act }: { all: readonly (readonly [T, string])[]; now: T; act: (v: T) => void }) => <div className="jchips">{all.map(([v, name]) => <button key={v} className={cx(v === now && "on")} onClick={() => act(v)}>{name}</button>)}</div>;
/** Keeps the places that were drawn for him with the build. */
export function drawn(areas: Area[]) { set({ areas }); const pid = useStudio.getState().scene?.project.project_id; if (pid) keepAreas(pid, areas); }
/** How big he is and where he may be. Also in the settings page. */
export function SizeAndPlace() {
  const s = useJeebes();
  return (
    <>
      <Slider label="His size" value={s.high} min={48} max={400} step={4} show={`${(s.high / 132).toFixed(1)}x`} onChange={(high) => set({ high })} />
      <div className="jchips"><button disabled={!s.on} onClick={() => { play("tap"); set({ mapping: true, panel: null }); useStudio.setState({ menu: false }); }}><MapIcon size={14} />Draw his places{s.areas.length > 0 && ` (${s.areas.length})`}</button>{s.areas.length > 0 && <button onClick={() => { play("drop"); drawn([]); }}>Let him go anywhere</button>}</div>
      <label className="switch"><input type="checkbox" checked={s.builds} onChange={(e) => set({ builds: e.target.checked })} /><i /><Hammer size={15} />He puts my builds together</label>
      {s.builds && <Slider label="Size there" value={s.big} min={0.4} max={2} step={0.05} show={`${s.big.toFixed(1)}x`} onChange={(big) => set({ big })} />}
    </>
  );
}
function Panel({ tab }: { tab: Tab }) {
  const s = useJeebes(), [text, setText] = useState(""), [away] = useState(() => { const r = document.querySelector(".him")?.getBoundingClientRect(); return !!r && r.left + r.width / 2 > innerWidth / 2; }), close = () => set({ panel: null });
  const send = () => { if (!text.trim()) return; tell(text.trim()); setText(""); play("send"); };
  return (
    <div className={cx("jpanel", away && "left")} role="dialog" aria-label="Jeebes">
      <header>{([["talk", "Talk", MessageCircle], ["place", "Size", Ruler]] as const).map(([id, name, I]) => <button key={id} className={cx(tab === id && "on")} onClick={() => set({ panel: id })}><I size={16} />{name}</button>)}<button onClick={() => { play("tap"); set({ panel: null }); useStudio.setState({ menu: true, menuPage: "wardrobe" }); }}><ShirtIcon size={16} />Looks</button><button className="round" aria-label="Close" onClick={close}><X size={17} /></button></header>
      <div className="inside">
        {tab === "talk" && <>
          <form onSubmit={(e) => { e.preventDefault(); send(); }}><input value={text} maxLength={300} placeholder="Say something, or: build me a duck" aria-label="Say something to Jeebes" onChange={(e) => setText(e.target.value)} /><button className="send" aria-label="Say it" disabled={!text.trim()}><Send size={17} /></button></form>
          <div className="jchips">{(Object.entries(ACTS) as [Act, string][]).filter(([a]) => a !== "show").map(([a, name]) => <button key={a} disabled={!s.moves || s.shown !== "whole"} onClick={() => { quiet(); spokeAt = -1e9; life?.ask(a); play("tap"); }}>{name}</button>)}</div>
        </>}
        {tab === "place" && <>
          <SizeAndPlace />
          <label className="switch"><input type="checkbox" checked={s.moves} onChange={(e) => set({ moves: e.target.checked })} /><i /><Palette size={15} />Moves</label>
          <label className="switch"><input type="checkbox" checked={s.voice} onChange={(e) => set({ voice: e.target.checked })} /><i /><Volume2 size={15} />Voice</label>
          <label className="switch"><input type="checkbox" checked={s.chatty} onChange={(e) => set({ chatty: e.target.checked })} /><i /><Eye size={15} />Talks on his own</label>
          <label className="switch"><input type="checkbox" checked={s.bubbles} onChange={(e) => set({ bubbles: e.target.checked })} /><i /><MessageCircle size={15} />Speech bubbles</label></>}
      </div>
    </div>
  );
}
