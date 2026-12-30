import { create } from "zustand";
import { useStudio } from "./store";
import { travelTunes } from "./travel";
import { file as at, TRAVEL } from "./where";

/** Plastic sounds made on the spot, and a radio with playful tunes. Both remember how loud they were. */
export interface Tune { file: string; title: string; by: string }
interface Sound { fx: number; music: number; on: boolean; tunes: Tune[]; now: string; playing: boolean }
const KEY = "brickforge-sound";
const old = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Sound>; } catch { return {}; } })();
export const useSound = create<Sound>(() => ({ fx: old.fx ?? 0.7, music: old.music ?? 0.3, on: old.on ?? true, tunes: [], now: old.now ?? "", playing: false }));
useSound.subscribe((s) => localStorage.setItem(KEY, JSON.stringify({ fx: s.fx, music: s.music, on: s.on, now: s.now })));

let ctx: AudioContext | null = null, hiss: AudioBuffer | null = null;
export function desk() {
  if (!ctx) {
    ctx = new AudioContext();
    hiss = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate);
    const d = hiss.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}
/** A short knock of hard plastic: filtered noise with a ring to it. */
function knock(at: number, pitch: number, loud: number, long = 0.05) {
  const c = desk(), t = c.currentTime + at, out = c.createGain(), n = c.createBufferSource(), band = c.createBiquadFilter(), ring = c.createOscillator(), rg = c.createGain();
  n.buffer = hiss; band.type = "bandpass"; band.frequency.value = pitch; band.Q.value = 3.2;
  out.gain.setValueAtTime(loud * useSound.getState().fx, t); out.gain.exponentialRampToValueAtTime(0.0008, t + long);
  ring.type = "triangle"; ring.frequency.setValueAtTime(pitch * 0.62, t); ring.frequency.exponentialRampToValueAtTime(pitch * 0.4, t + long); rg.gain.value = 0.35;
  n.connect(band).connect(out); ring.connect(rg).connect(out); out.connect(c.destination);
  n.start(t, Math.random() * 0.3, long + 0.02); ring.start(t); ring.stop(t + long + 0.02);
}
function tone(at: number, from: number, to: number, loud: number, long: number, type: OscillatorType = "square") {
  const c = desk(), t = c.currentTime + at, o = c.createOscillator(), g = c.createGain(), soft = c.createBiquadFilter();
  o.type = type; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + long);
  soft.type = "lowpass"; soft.frequency.value = 2600;
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(loud * useSound.getState().fx, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0008, t + long);
  o.connect(soft).connect(g).connect(c.destination); o.start(t); o.stop(t + long + 0.02);
}
function sweep(up: boolean) {
  const c = desk(), t = c.currentTime, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
  n.buffer = hiss; n.loop = true; f.type = "bandpass"; f.Q.value = 1.4; f.frequency.setValueAtTime(up ? 350 : 2600, t); f.frequency.exponentialRampToValueAtTime(up ? 2800 : 300, t + 0.42);
  g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.32 * useSound.getState().fx, t + 0.14); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.45);
  n.connect(f).connect(g).connect(c.destination); n.start(t); n.stop(t + 0.5);
}
const some = (a: number, b: number) => a + Math.random() * (b - a);
const FX = {
  tap: () => knock(0, some(2600, 3100), 0.28, 0.025),
  snap: () => { knock(0, some(2100, 2500), 0.7, 0.035); knock(0.045, some(1250, 1450), 0.8, 0.06); },
  lift: () => { knock(0, some(1500, 1700), 0.55, 0.03); knock(0.03, some(2700, 3100), 0.5, 0.03); },
  drop: () => { knock(0, some(850, 1150), 0.7, 0.07); knock(0.07, some(1700, 2300), 0.28, 0.03); },
  tumble: () => { for (let k = 0; k < 26; k++) knock(k * 0.022 + some(0, 0.03), some(900, 3200), some(0.12, 0.5), some(0.02, 0.06)); },
  apart: () => { sweep(true); for (let k = 0; k < 9; k++) knock(0.05 + k * 0.03, some(1500, 3000), 0.25, 0.03); },
  together: () => { sweep(false); knock(0.4, 1200, 0.8, 0.07); knock(0.44, 2100, 0.5, 0.04); },
  send: () => { tone(0, 520, 780, 0.13, 0.09, "triangle"); tone(0.07, 780, 1040, 0.11, 0.1, "triangle"); },
  hello: () => { tone(0, 660, 660, 0.12, 0.12, "triangle"); tone(0.1, 880, 880, 0.12, 0.18, "triangle"); },
  win: () => { [523, 659, 784, 1047].forEach((f, k) => tone(k * 0.085, f, f, 0.12, k === 3 ? 0.42 : 0.13)); [1319, 1568].forEach((f) => tone(0.34, f, f, 0.05, 0.4, "triangle")); knock(0.34, 2300, 0.4, 0.05); },
  bonk: () => { tone(0, 190, 95, 0.3, 0.2, "triangle"); knock(0, 420, 0.6, 0.09); },
  boing: () => { tone(0, 170, 520, 0.2, 0.16, "sine"); tone(0.15, 520, 260, 0.14, 0.18, "sine"); },
};
let lastAt = 0;
export function play(name: keyof typeof FX) {
  if (!useSound.getState().fx || !navigator.userActivation?.hasBeenActive) return;
  const now = performance.now();
  if (name === "tap" && now - lastAt < 60) return;
  lastAt = now;
  try { FX[name](); } catch { /* a browser without sound still builds */ }
}

// ---------------------------------------------------------------- the radio
const radio = new Audio();
radio.preload = "none";
radio.onended = () => skip(1);
radio.onplaying = () => useSound.setState({ playing: true });
radio.onpause = () => useSound.setState({ playing: false });
let missed = 0;
radio.onerror = () => { if (radio.src && ++missed < 4) skip(1); else useSound.setState({ playing: false }); };
export function tune(file: string) {
  useSound.setState({ now: file, on: true });
  radio.src = at(`/api/music/${encodeURIComponent(file)}`);
  radio.volume = useSound.getState().music;
  void radio.play().then(() => { missed = 0; }).catch(() => {});
}
export function skip(by: number) {
  const { tunes, now } = useSound.getState(), k = tunes.findIndex((t) => t.file === now);
  if (tunes.length) tune(tunes[(k + by + tunes.length) % tunes.length].file);
}
export function radioOn(on: boolean) {
  useSound.setState({ on });
  if (!on) return radio.pause();
  const s = useSound.getState();
  if (radio.src) { radio.volume = s.music; void radio.play().catch(() => {}); } else if (s.tunes.length) tune(s.tunes.some((t) => t.file === s.now) ? s.now : s.tunes[0].file);
}
export function setMusic(music: number) { radio.volume = music; useSound.setState({ music }); if (music > 0 && !useSound.getState().playing) radioOn(true); }

/** Fetches the tunes, waits for the first touch (browsers want one) and ties the sounds to what happens in the studio. */
export function wireSound() {
  const stop = new AbortController(), on = { signal: stop.signal, capture: true };
  void (TRAVEL ? travelTunes() : fetch("/api/music").then((r) => r.json())).then((tunes: Tune[]) => {
    const { now, on: want } = useSound.getState();
    useSound.setState({ tunes, now: tunes.some((t) => t.file === now) ? now : (tunes[Math.floor(Math.random() * tunes.length)]?.file ?? "") });
    if (want && navigator.userActivation?.hasBeenActive) radioOn(true);
  }).catch(() => {});
  const first = () => { if (useSound.getState().on && !useSound.getState().playing && useSound.getState().tunes.length) { radioOn(true); removeEventListener("pointerup", first, true); } };
  addEventListener("pointerup", first, on);
  addEventListener("click", (e) => { if ((e.target as HTMLElement).closest?.("button, a, .switch, label.btn, select")) play("tap"); }, on);
  document.addEventListener("visibilitychange", () => { if (document.hidden) radio.pause(); else if (useSound.getState().on && radio.src) void radio.play().catch(() => {}); }, on);
  const off = useStudio.subscribe((s, o) => {
    if (s.explode > 0 !== o.explode > 0) play(s.explode > 0 ? "apart" : "together");
    if (s.assembly && !o.assembly) play("apart");
    if (s.carrying && !o.carrying) play("lift");
    if (s.waiting.length && s.waiting.length < o.waiting.length) play("drop");
    if (s.step !== o.step && s.step !== null && s.playing) play("snap");
    if (s.toasts.length > o.toasts.length && s.toasts[s.toasts.length - 1].bad) play("bonk");
    if (s.scene && o.scene && s.scene.rev !== o.scene.rev && s.scene.project.project_id === o.scene.project.project_id) {
      const d = s.scene.bricks.length - o.scene.bricks.length;
      play(d > 12 ? "tumble" : d < 0 ? "lift" : "snap");
    }
    if (s.chat.length > o.chat.length && s.chat[s.chat.length - 1].role === "ai") { const m = s.chat[s.chat.length - 1]; play(m.bad ? "bonk" : m.after ? "win" : "hello"); }
  });
  return () => { off(); stop.abort(); radio.pause(); };
}
