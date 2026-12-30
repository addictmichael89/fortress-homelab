// What a controller needs on the screen: the hand, what the buttons do right now, letters to type with, lists to pick from.
import { ArrowBigUp, Check, Delete, Gamepad2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useHand } from "../lib/hand";
import { usePlay } from "../jeebes/play";
import { useQuest } from "../jeebes/quest";
import { useCity } from "../lib/city";
import { fill, type Make, usePad } from "../lib/pad";
import { useStudio } from "../lib/store";
import { cx, Slider } from "./bits";

const FACE: Record<Make, string[]> = { xbox: ["A", "B", "X", "Y"], ps: ["✕", "○", "□", "△"], switch: ["B", "A", "Y", "X"] }, REST: Record<Make, Record<number, string>> = { xbox: { 4: "LB", 5: "RB", 6: "LT", 7: "RT", 8: "View", 9: "Menu", 10: "L3", 11: "R3" }, ps: { 4: "L1", 5: "R1", 6: "L2", 7: "R2", 8: "Create", 9: "Options", 10: "L3", 11: "R3" }, switch: { 4: "L", 5: "R", 6: "ZL", 7: "ZR", 8: "−", 9: "+", 10: "L3", 11: "R3" } };
export function Glyph({ k }: { k: number | string }) { const make = usePad((s) => s.make); return <kbd className={cx("glyph", typeof k === "number" && k < 4 && `f${k} ${make}`)}>{typeof k === "string" ? k : k < 4 ? FACE[make][k] : REST[make][k]}</kbd>; }

function useHints(): [number | string, string][] {
  const p = usePad(), h = useHand(), s = useStudio(), play = usePlay((x) => x.on), fly = usePlay((x) => x.fly), stage = useQuest((x) => x.stage), city = useCity((x) => x.on);
  if (play) return [["L", "Walk"], ["R", "Look"], [0, fly ? "Up" : "Jump"], ...(fly ? [[1, "Down"] as [number, string]] : []), [3, "Fly"], ...(city ? [] : [["✚", "Choose"], [2, stage === "find" ? "Quick grab" : stage === "carry" ? "Put it on" : "Press"]] as [number | string, string][]), [9, "Back"]];
  if (p.typing) return [[0, "Press"], [2, "Delete"], [3, "Space"], [9, "Done"], [1, "Close"]];
  if (p.choosing || p.help) return [[0, "Pick"], [1, "Close"]];
  if (s.menu || s.dialog) return [[0, "Press"], ["✚", "Next button"], [1, "Back"]];
  if (h.on) return h.held ? [[2, h.ready ? "Put it in" : "Shake it"], [0, "Click it in"], [1, "Put back"], [3, "Explode"], [11, "X-ray"], [10, "Look"], ["R", "Turn"]] : [[2, "Next brick"], [0, "Pick up"], [4, "Before"], [5, "After"], [3, "Explode"], [11, "X-ray"], [1, "Stop"]];
  if (s.carrying) return [[0, "Put it down"], [2, "Turn it"], [1, "Cancel"]];
  if (s.assembly) return [[2, s.assembly.paused ? "Go on" : "Pause"], ["R", "Turn"], [1, "Back"], [9, "Menu"]];
  return [[0, "Press"], ["R", "Turn"], [7, "Zoom"], [3, "Explode"], [11, "Bricks"], [10, "Center"], [9, "Menu"], [8, "Help"]];
}

const ROWS = ["1234567890", "qwertyuiop", "asdfghjkl-", "zxcvbnm,.?"];
function Letters({ to }: { to: HTMLInputElement | HTMLTextAreaElement }) {
  const [text, setText] = useState(to.value), [big, setBig] = useState(!to.value), close = () => usePad.setState({ typing: null });
  const say = (v: string) => { setText(v); fill(to, v); };
  const add = (c: string) => { say(text + (big ? c.toUpperCase() : c)); setBig(false); };
  const done = () => { close(); to.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); };
  useEffect(() => { const f = (e: Event) => { const k = (e as CustomEvent<string>).detail; if (k === "back") say(text.slice(0, -1)); else if (k === "space") add(" "); else if (k === "shift") setBig(!big); else done(); }; addEventListener("padkey", f); return () => removeEventListener("padkey", f); });
  return (
    <div className="padkeys" role="dialog" aria-label="Letters">
      <div className="written"><span>{text || <i>{to.placeholder}</i>}</span><button className="round" aria-label="Close" onClick={close}><X size={17} /></button></div>
      {ROWS.map((r) => <div key={r} className="keys">{[...r].map((c) => <button key={c} onClick={() => add(c)}>{big ? c.toUpperCase() : c}</button>)}</div>)}
      <div className="keys"><button className={cx("wide", big && "on")} aria-label="Capital letter" onClick={() => setBig(!big)}><ArrowBigUp size={19} /></button><button className="space" onClick={() => add(" ")}>space</button><button className="wide" aria-label="Delete a letter" onClick={() => say(text.slice(0, -1))}><Delete size={19} /></button><button className="wide go" onClick={done}><Check size={19} />Done</button></div>
    </div>
  );
}
function Choices({ of }: { of: HTMLSelectElement }) {
  return <div className="padlist" role="dialog" aria-label="Pick one">{[...of.options].map((o) => <button key={o.value} className={cx(o.value === of.value && "on")} disabled={o.disabled} onClick={() => { fill(of, o.value); usePad.setState({ choosing: null }); }}>{o.label}</button>)}</div>;
}
const LAYOUT: [number | string, string][] = [["L", "Moves the hand"], [0, "Press, hold and drag"], ["✚", "From button to button, sliders left and right"], ["R", "Turns the build, scrolls a list"], [4, "Undo. Held with the right stick: slides the picture"], [5, "Do it again"], [6, "Zoom out"], [7, "Zoom in"], [2, "Next brick, put it in, pause, turn it"], [3, "Explode"], [1, "Back"], [10, "Look at it"], [11, "Bricks and tools, or X-ray while you build"], [9, "Menu"], [8, "This page"]];
export function Layout() { return <div className="padkeysheet">{LAYOUT.map(([k, what]) => <div key={k}><Glyph k={k} /><span>{what}</span></div>)}</div>; }

export function PadSettings() {
  const p = usePad(), to = usePad.setState;
  return (
    <section><h3><Gamepad2 size={18} />Controller</h3>
      <p className="empty">{p.here ? `${p.name} is connected` : "Connect one and press any button. The page changes over by itself."}</p>
      <Slider label="Hand speed" value={p.speed} min={0.4} max={2} step={0.1} show={`${p.speed.toFixed(1)}x`} onChange={(speed) => to({ speed })} />
      <Slider label="Camera speed" value={p.look} min={0.4} max={2} step={0.1} show={`${p.look.toFixed(1)}x`} onChange={(look) => to({ look })} />
      <label className="switch"><input type="checkbox" checked={p.invert} onChange={(e) => to({ invert: e.target.checked })} /><i />Up looks down</label>
      <label className="switch"><input type="checkbox" checked={p.rumble} onChange={(e) => to({ rumble: e.target.checked })} /><i />Rumble</label>
      <label className="switch"><input type="checkbox" checked={p.hints} onChange={(e) => to({ hints: e.target.checked })} /><i />Show what the buttons do</label>
      <details className="credits"><summary>All buttons</summary><Layout /></details>
    </section>
  );
}

export function PadLayer() {
  const p = usePad(), hints = useHints(), dialog = useStudio((s) => s.dialog), play = usePlay((x) => x.on), [into, setInto] = useState<Element>(document.body);
  // A dialog lies over the whole page and leaves the rest out of reach, so the hand goes in with it.
  useEffect(() => { const t = setTimeout(() => setInto(document.querySelector("dialog[open]") ?? document.body)); return () => clearTimeout(t); }, [dialog]);
  if (!p.on) return null;
  return createPortal(
    <>
      {p.hints && <div className="padhints" aria-hidden="true">{hints.map(([k, what]) => <span key={`${k}${what}`}><Glyph k={k} />{what}</span>)}</div>}
      {p.typing && <Letters to={p.typing} />}{p.choosing && <Choices of={p.choosing} />}
      {p.help && <div className="padhelp" role="dialog" aria-label="Controller buttons"><header><h2>Controller</h2><button className="round" aria-label="Close" onClick={() => usePad.setState({ help: false })}><X size={17} /></button></header><Layout /></div>}
      {!play && <div className={cx("padhand", p.down && "down", p.over && "over")} style={{ transform: `translate(${p.x}px, ${p.y}px)` }} aria-hidden="true"><svg viewBox="0 0 40 46" width="40" height="46"><path d="M5 3.5c3-2.6 7-1 7 3.2v11.6l13.4 2.2c5 .9 7.6 3.6 7.6 8.3v5.7c0 5.8-3.9 9.5-9.8 9.5h-5.5c-4 0-6.7-1.6-8.7-5L3.1 28.700C1.300 25.500 2.400 22 5 20.500z" /></svg></div>}
    </>, into.isConnected ? into : document.body);
}
