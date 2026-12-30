import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useStudio } from "../lib/store";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Dot({ color, size = 12 }: { color: number; size?: number }) {
  const l = useStudio((s) => s.looks.get(color));
  return <i className={cx("dot", l?.trans && "clear", l && ["metal", "chrome", "pearl"].includes(l.finish) && "shiny")} style={{ background: l?.hex ?? "#888", width: size, height: size }} title={l?.name} />;
}
export const useColor = (c: number | undefined) => useStudio((s) => (c === undefined ? "" : (s.looks.get(c)?.name ?? "")));

export function Slider({ label, value, min = 0, max = 1, step = 0.01, show, onChange }: { label: string; value: number; min?: number; max?: number; step?: number; show?: string; onChange: (v: number) => void }) {
  return (
    <label className="slider">
      <span>{label}</span>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} style={{ "--at": `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties} onChange={(e) => onChange(+e.target.value)} />
      <b className="mono">{show ?? Math.round(value * 100)}</b>
    </label>
  );
}

/** A number that rolls to its new value. */
export function Count({ n }: { n: number }) {
  const [now, setNow] = useState(n), from = useRef(n);
  useEffect(() => {
    const a = from.current, t0 = performance.now();
    if (a === n) return;
    let f = 0;
    const run = (t: number) => {
      const k = Math.min(1, (t - t0) / 420), v = Math.round(a + (n - a) * (1 - (1 - k) ** 3));
      from.current = v;
      setNow(v);
      if (k < 1) f = requestAnimationFrame(run);
    };
    f = requestAnimationFrame(run);
    return () => cancelAnimationFrame(f);
  }, [n]);
  return <span className="mono">{now.toLocaleString()}</span>;
}

/** A button with a sheet under it. The sheet hangs on the page itself, so nothing around the button can cut it off. */
export function Pop({ button, children, className, title, align = "left" }: { button: ReactNode; children: (close: () => void) => ReactNode; className?: string; title: string; align?: "left" | "right" }) {
  const [at, setAt] = useState<React.CSSProperties | null>(null), box = useRef<HTMLDivElement>(null), sheet = useRef<HTMLDivElement>(null);
  const open = () => { const r = box.current!.getBoundingClientRect(), top = r.bottom + 8; setAt(align === "right" ? { top, right: Math.max(8, innerWidth - r.right) } : { top, left: Math.max(8, Math.min(r.left, innerWidth - 348)) }); };
  // Wide sheets move left until they fit. offsetWidth, not the rectangle: that one still grows while the sheet drops in.
  useLayoutEffect(() => { const w = sheet.current?.offsetWidth; if (!at || !w) return; const most = Math.max(8, innerWidth - 8 - w); if (at.left !== undefined ? +at.left > most : +at.right! > most) setAt(at.left !== undefined ? { top: at.top, left: most } : { top: at.top, right: most }); }, [at]);
  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null), out = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node) && !sheet.current?.contains(e.target as Node)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); close(); } };
    addEventListener("pointerdown", out, true);
    addEventListener("keydown", key, true);
    addEventListener("resize", close);
    return () => { removeEventListener("pointerdown", out, true); removeEventListener("keydown", key, true); removeEventListener("resize", close); };
  }, [at]);
  return (
    <div className={cx("pop", className)} ref={box}>
      <button className={cx("btn", at && "on")} title={title} aria-label={title} aria-expanded={!!at} onClick={() => (at ? setAt(null) : open())}>{button}</button>
      {at && createPortal(<div className="sheet" ref={sheet} style={at}>{children(() => setAt(null))}</div>, document.body)}
    </div>
  );
}

/** The studs along the top of a plate. */
export const Studs = ({ n }: { n: number }) => <div className="studrow" aria-hidden="true">{Array.from({ length: n }, (_, k) => <i key={k} />)}</div>;

/** A number box that may be empty while somebody types. It speaks up when they are done. */
export function NumberBox({ label, value, low, high, done }: { label: string; value: number; low: number; high: number; done: (n: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const end = () => { const n = Math.min(high, Math.max(low, Math.round(+text) || value)); setText(String(n)); if (n !== value) done(n); };
  return <input inputMode="numeric" aria-label={label} title={`${low} to ${high}`} value={text} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value.replace(/\D/g, "").slice(0, 3))} onBlur={end} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

/** A mouse picks a thing up at once. A finger scrolls the list; it picks up with a sideways drag or a tap. */
export function lift(start: (at: { clientX: number; clientY: number }) => void, e: { button: number; pointerType: string; clientX: number; clientY: number; preventDefault(): void }) {
  if (e.button !== 0) return;
  if (e.pointerType === "mouse") { e.preventDefault(); start(e); return; }
  const x = e.clientX, y = e.clientY, stop = new AbortController(), on = { signal: stop.signal };
  addEventListener("pointermove", (m) => { if (Math.abs(m.clientX - x) > 10) { stop.abort(); start(m); } else if (Math.abs(m.clientY - y) > 14) stop.abort(); }, on);
  addEventListener("pointerup", (u) => { stop.abort(); start(u); }, on);
  addEventListener("pointercancel", () => stop.abort(), on);
}
