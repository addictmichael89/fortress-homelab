import { Brush as BrushIcon, Eraser, Hand, ImageUp, PaintBucket, Sparkles, Trash2, TreePine, Undo2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { canUnground, dab, get, reground, set, toast, unground, useStudio } from "../lib/store";
import type { Brush, GroundKit } from "../lib/types";
import { TRAVEL } from "../lib/where";
import { cx, Dot, NumberBox, Slider } from "./bits";

let kit: GroundKit | null = null;
export const loadKit = async () => (kit ??= await api.groundKit());
export const brushOn = (x: number, z: number, first: boolean) => { if (kit) dab(x, z, first, kit.props); };

// The last picture stays at hand, so its size and number of colours can still be changed.
let picture: Blob | null = null;
const fit = { tones: 8, smooth: false };
const size = () => { const g = get().ground.ground; return g ? [g.w, g.d] : [48, 48]; };
export async function dropPicture(file: Blob | null | undefined) {
  if (!file) return;
  if (!file.type.startsWith("image/")) { toast("Drop a picture: PNG, JPG or WebP.", true); return; }
  if (!get().scene) { toast("Open or start a build first.", true); return; }
  picture = file;
  const [w, d] = size();
  set({ drawing: true });
  await reground((id) => api.pictureGround(id, file, w, d, fit.tones, fit.smooth));
  set({ drawing: false });
}

const TOOLS: [Brush["tool"], string, typeof Hand][] = [["paint", "Brush", BrushIcon], ["fill", "Fill", PaintBucket], ["plant", "Plant", TreePine], ["clear", "Take away plants", Eraser]];
const NAMES: Record<string, string> = { tree: "Tree", pine: "Tall pine", small_pine: "Pine", bush: "Bush", flower: "Flower", rock: "Rock" };
const SIZES: [string, number, number][] = [["S", 16, 16], ["M", 32, 32], ["L", 48, 48], ["Wide", 64, 32], ["XL", 96, 96]];

function Map2D() {
  const g = useStudio((s) => s.ground.ground), looks = useStudio((s) => s.looks), brush = useStudio((s) => s.brush), can = useRef<HTMLCanvasElement>(null), last = useRef<[number, number] | null>(null);
  useEffect(() => {
    const c = can.current;
    if (!c || !g) return;
    const k = Math.max(3, Math.floor(540 / Math.max(g.w, g.d))), x = c.getContext("2d")!;
    c.width = g.w * k; c.height = g.d * k;
    g.cells.forEach((v, i) => {
      const cx = (i % g.w) * k, cz = Math.floor(i / g.w) * k;
      x.fillStyle = looks.get(v)?.hex ?? "#888";
      x.fillRect(cx, cz, k, k);
      if (!g.smooth[i]) { x.fillStyle = "#ffffff1c"; x.beginPath(); x.arc(cx + k / 2, cz + k / 2, k * 0.3, 0, 7); x.fill(); }
    });
    for (const p of g.props) {
      const n = (kit?.props[p.kind]?.size ?? 1) * k;
      x.fillStyle = p.kind === "rock" ? "#8a9096" : p.kind === "flower" ? "#ff5d8f" : "#0b6b2e"; x.strokeStyle = "#0008"; x.lineWidth = 1.5;
      x.beginPath(); x.arc(p.x * k + n / 2, p.z * k + n / 2, n * 0.46, 0, 7); x.fill(); x.stroke();
    }
  }, [g, looks]);
  if (!g) return null;
  const at = (e: React.PointerEvent): [number, number] => { const r = e.currentTarget.getBoundingClientRect(); return [Math.floor(((e.clientX - r.left) / r.width) * g.w), Math.floor(((e.clientY - r.top) / r.height) * g.d)]; };
  return (
    <canvas ref={can} className={cx("groundmap", !brush && "idle")} role="img" aria-label="The base from above" onPointerDown={(e) => { if (!get().brush) return; e.currentTarget.setPointerCapture(e.pointerId); last.current = at(e); brushOn(...last.current, true); }}
      onPointerMove={(e) => { if (!last.current || !e.buttons) return; const [a, b] = last.current, c = at(e), n = Math.max(Math.abs(c[0] - a), Math.abs(c[1] - b)); for (let k = 1; k <= n; k++) brushOn(Math.round(a + ((c[0] - a) * k) / n), Math.round(b + ((c[1] - b) * k) / n), false); last.current = c; }}
      onPointerUp={() => { last.current = null; }} />
  );
}

export function Ground() {
  const scene = useStudio((s) => s.scene), ground = useStudio((s) => s.ground), brush = useStudio((s) => s.brush), drawing = useStudio((s) => s.drawing), looks = useStudio((s) => s.looks);
  const [k, setK] = useState(kit), [wish, setWish] = useState(""), [over, setOver] = useState(false), [parts, setParts] = useState(false), [tones, setTones] = useState(fit.tones), [smooth, setSmooth] = useState(fit.smooth);
  const g = ground.ground, [w, setW] = useState(48), [d, setD] = useState(48);
  useEffect(() => { void loadKit().then(setK).catch((e) => toast(e.message, true)); return () => set({ brush: null }); }, []);
  useEffect(() => { if (g) { setW(g.w); setD(g.d); } }, [g?.w, g?.d]);
  if (!scene) return <p className="empty">Open a build to give it a base.</p>;
  const busy = async (work: () => Promise<void>) => { set({ drawing: true }); await work(); set({ drawing: false }); };
  const clip = (n: number) => Math.min(k?.high ?? 96, Math.max(k?.low ?? 4, Math.round(n) || 4));
  const resize = (a: number, b: number) => { const x = clip(a), z = clip(b); setW(x); setD(z); if (!g || g.w !== x || g.d !== z) void busy(() => reground((id) => api.sizeGround(id, x, z))); };
  const draw = () => { const t = wish.trim(); if (t.length > 1 && !drawing) void busy(() => reground((id) => api.drawGround(id, t, clip(w), clip(d)))); };
  const use = (o: Partial<Brush>) => set({ brush: { ...(brush ?? { tool: "paint", color: k?.colors[0] ?? 2, size: 2, smooth: false, prop: "tree" }), ...o } });
  const again = () => { if (picture) void dropPicture(picture); };
  return (
    <div className="ground">
      {!TRAVEL && <div className="search wish"><Sparkles size={13} /><input placeholder="A park with a pond…" value={wish} disabled={drawing} onChange={(e) => setWish(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") draw(); }} />{drawing ? <i className="spin" /> : <button className="btn go" disabled={wish.trim().length < 2} onClick={draw}>Draw</button>}</div>}
      <div className="sizes"><NumberBox label="Studs wide" value={w} low={k?.low ?? 4} high={k?.high ?? 96} done={(n) => (g ? resize(n, d) : setW(n))} /><span>×</span><NumberBox label="Studs deep" value={d} low={k?.low ?? 4} high={k?.high ?? 96} done={(n) => (g ? resize(w, n) : setD(n))} />
        <div className="seg">{SIZES.map(([n, a, b]) => <button key={n} title={`${a} × ${b} studs`} className={cx(g?.w === a && g?.d === b && "on")} disabled={drawing} onClick={() => resize(a, b)}>{n}</button>)}</div></div>
      <label className={cx("dropzone", over && "on", drawing && "off")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); void dropPicture(e.dataTransfer.files[0]); }}><ImageUp size={18} />Add a photo
        <input type="file" accept="image/*" className="unseen" disabled={drawing} onChange={(e) => { void dropPicture(e.target.files?.[0]); e.target.value = ""; }} /></label>
      {picture && g && <div className="fit"><Slider label="Colours" value={tones} min={2} max={24} step={1} show={`${tones}`} onChange={(v) => { fit.tones = v; setTones(v); }} /><button className={cx("btn", smooth && "on")} title="Lay the picture in smooth tiles" onClick={() => { fit.smooth = !smooth; setSmooth(!smooth); again(); }}>Tiles</button><button className="btn" disabled={drawing} onClick={again}>Redo</button></div>}
      {g && (
        <>
          <div className="gtools"><button className={cx("btn", !brush && "on")} title="Turn the view" onClick={() => set({ brush: null })}><Hand size={14} /></button>
            {TOOLS.map(([id, name, I]) => <button key={id} className={cx("btn", brush?.tool === id && "on")} title={name} aria-label={name} onClick={() => use({ tool: id })}><I size={14} /></button>)}
            <span className="grow" /><button className="btn" title="Undo (Ctrl+Z)" disabled={!canUnground() || drawing} onClick={unground}><Undo2 size={14} /></button></div>
          {(brush?.tool === "paint" || brush?.tool === "fill") && (
            <div className="brush"><div className="inks">{k?.colors.map((c) => <button key={c} className={cx(brush.color === c && "on")} aria-label={looks.get(c)?.name} onClick={() => use({ color: c })}><Dot color={c} size={19} /></button>)}</div>
              <div className="row"><div className="seg"><button className={cx(!brush.smooth && "on")} onClick={() => use({ smooth: false })}>Studs</button><button className={cx(brush.smooth && "on")} onClick={() => use({ smooth: true })}>Tiles</button></div>
                {brush.tool === "paint" && <div className="seg">{[1, 2, 4, 8].map((n) => <button key={n} title={`${n} × ${n} studs`} className={cx("mono", brush.size === n && "on")} onClick={() => use({ size: n })}>{n}</button>)}</div>}</div></div>
          )}
          {brush?.tool === "plant" && <div className="brush seg plants">{Object.keys(k?.props ?? {}).map((p) => <button key={p} className={cx(brush.prop === p && "on")} onClick={() => use({ prop: p })}>{NAMES[p] ?? p}</button>)}</div>}
          <Map2D />
          {ground.ground && <div className="gsum"><button className="name" aria-expanded={parts} onClick={() => setParts(!parts)}><b className="mono">{ground.need}</b> pieces{!TRAVEL && <>, you own <b className="mono">{ground.own}</b></>}</button><button className="tiny" title="Take the base away" onClick={() => void reground((id) => api.dropGround(id))}><Trash2 size={13} /></button></div>}
          {parts && ground.ground && <div className="lots">{ground.parts.map((p) => <div key={`${p.part}/${p.color}`} className="lot still"><Dot color={p.color} size={16} /><span>{p.name}<small>{p.part}</small></span><b className={cx("mono", p.own < p.need && "short")}>{TRAVEL ? p.need : `${p.own}/${p.need}`}</b></div>)}</div>}
        </>
      )}
    </div>
  );
}
