// The table from straight above. Whatever stands on it is in the picture, so his places can be drawn around it.
import { Check, Circle, Magnet, Pencil, Square, Trash2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { play } from "../lib/sound";
import { view } from "../lib/store";
import { cx } from "../ui/bits";
import { type Area, footprint, type Kind, onFloor, outline, sizeOf, snapped, type Spot, STUD, within } from "./floor";
import { drawn, useJeebes } from "./Jeebes";

const TOOLS = [["box", "Box", Square], ["round", "Circle", Circle], ["free", "Freehand", Pencil]] as const;
const PAINT = ["#ffcf00", "#ff8a1f", "#a5ca18", "#36c5f0", "#ff5fa2", "#b48cff"];

export function FloorMap() {
  const areas = useJeebes((s) => s.areas), [tool, setTool] = useState<Kind>("box"), [snap, setSnap] = useState(true), [chosen, setChosen] = useState<number | null>(null), [trail, setTrail] = useState<Spot[]>([]), [, redraw] = useState(0), el = useRef<SVGSVGElement>(null);
  const v = view.it!, table = v.table.box, low = table.isEmpty() ? 0 : table.min.y;
  useEffect(() => {
    view.it?.plan(true); let raf = 0, was = "";
    const look = () => { raf = requestAnimationFrame(look); const c = view.it?.lens.camera, now = c ? c.position.toArray().map((n) => n.toFixed(2)).join() + innerWidth + innerHeight : ""; if (now !== was) { was = now; redraw((n) => n + 1); } };
    raf = requestAnimationFrame(look);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); useJeebes.setState({ mapping: false }); } };
    addEventListener("keydown", key, true);
    return () => { cancelAnimationFrame(raf); removeEventListener("keydown", key, true); view.it?.plan(false, useJeebes.getState().areas.flatMap((a) => a.edge)); };
  }, []);
  const at = (p: Spot) => { const q = new THREE.Vector3(p.x, low, p.z).project(v.lens.camera); return [((q.x + 1) / 2) * v.lens.el.clientWidth, ((1 - q.y) / 2) * v.lens.el.clientHeight] as const; };
  const line = (edge: Spot[]) => edge.map((p) => at(p).map((n) => n.toFixed(1)).join(",")).join(" ");
  const mid = table.isEmpty() ? new THREE.Vector3() : table.getCenter(new THREE.Vector3()), most = 4000;
  const spot = (e: { clientX: number; clientY: number }) => { const r = el.current!.getBoundingClientRect(); return onFloor({ x: e.clientX - r.left, y: e.clientY - r.top }, v.lens, low, mid, most); };
  const fine = (p: Spot) => (snap && tool !== "free" ? snapped(p) : p);
  const down = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button) return;
    const from = spot(e), hit = [...areas].reverse().find((a) => within(a.edge, from)), t = e.currentTarget; t.setPointerCapture(e.pointerId);
    let way: Spot[] = [fine(from)], moved: Area[] | null = null, far = 0; const start = { x: e.clientX, y: e.clientY };
    const move = (m: PointerEvent) => {
      far = Math.max(far, Math.hypot(m.clientX - start.x, m.clientY - start.y)); if (far < 7) return;
      const p = spot(m);
      if (hit && hit.id === chosen) { const d = snap ? snapped({ x: p.x - from.x, z: p.z - from.z }) : { x: p.x - from.x, z: p.z - from.z }; moved = areas.map((a) => (a.id === hit.id ? { ...a, edge: hit.edge.map((q) => ({ x: q.x + d.x, z: q.z + d.z })) } : a)); useJeebes.setState({ areas: moved }); return; }
      const last = way[way.length - 1]; if (tool === "free") { if (Math.hypot(p.x - last.x, p.z - last.z) > STUD * 0.4) way = [...way, p]; } else way = [way[0], fine(p)];
      setTrail(way);
    };
    const end = () => {
      t.removeEventListener("pointermove", move); t.removeEventListener("pointerup", end); t.removeEventListener("pointercancel", end); setTrail([]);
      if (moved) { drawn(moved); play("snap"); return; }
      if (far < 7) { setChosen(hit ? (hit.id === chosen ? null : hit.id) : null); play("tap"); return; }
      const edge = outline(tool, way);
      if (hit?.id === chosen && hit || edge.length < 3 || sizeOf(edge) < STUD * STUD * 6) return;       // too small for him to stand in
      const id = Math.max(0, ...areas.map((a) => a.id)) + 1; drawn([...areas, { id, kind: tool, edge }]); setChosen(null); play("snap");
    };
    t.addEventListener("pointermove", move); t.addEventListener("pointerup", end); t.addEventListener("pointercancel", end);
  };
  const foot = footprint(table, 0), [ax] = at({ x: 0, z: 0 }), [bx] = at({ x: STUD * 4, z: 0 }), [ox, oy] = at({ x: 0, z: 0 }), cell = Math.abs(bx - ax), now = trail.length > 1 ? outline(tool, trail) : null;
  return (
    <div className="floormap" role="dialog" aria-label="Jeebes' places on the table">
      <svg ref={el} onPointerDown={down}>
        {cell > 5 && <><defs><pattern id="studs" width={cell} height={cell} x={ox} y={oy} patternUnits="userSpaceOnUse"><path d={`M ${cell} 0 H 0 V ${cell}`} /></pattern></defs><rect className="grid" width="100%" height="100%" fill="url(#studs)" /></>}
        {foot && <polygon className="build" points={line([{ x: foot.l, z: foot.t }, { x: foot.r, z: foot.t }, { x: foot.r, z: foot.b }, { x: foot.l, z: foot.b }])} />}
        {areas.map((a, k) => { const c = a.edge.reduce((s, p) => ({ x: s.x + p.x / a.edge.length, z: s.z + p.z / a.edge.length }), { x: 0, z: 0 }), [x, y] = at(c); return <g key={a.id} className={cx("area", a.id === chosen && "on")} style={{ color: PAINT[k % PAINT.length] }}><polygon points={line(a.edge)} /><text x={x} y={y}>{k + 1}</text></g>; })}
        {now && <polygon className="new" points={line(now)} />}
      </svg>
      <div className="maptop"><b>Where may Jeebes be?</b><span>{chosen !== null ? "Drag it to another spot, or delete it" : areas.length ? "Draw more, or tap one to move or delete it" : "Draw around the build. None means anywhere"}</span></div>
      <div className="mapbar">
        {TOOLS.map(([id, name, I]) => <button key={id} aria-pressed={tool === id} className={cx("tool", tool === id && "on")} onClick={() => { play("tap"); setTool(id); setChosen(null); }}><I size={18} /><span>{name}</span></button>)}
        <button aria-pressed={snap} className={cx("tool", snap && "on")} onClick={() => { play("tap"); setSnap(!snap); }}><Magnet size={18} /><span>Snap</span></button>
        <button className="tool r" disabled={!areas.length} onClick={() => { play("drop"); drawn(chosen === null ? [] : areas.filter((a) => a.id !== chosen)); setChosen(null); }}><Trash2 size={18} /><span>{chosen === null ? "Delete all" : "Delete"}</span></button>
        <button className="tool y" onClick={() => { play("win"); useJeebes.setState({ mapping: false }); }}><Check size={18} /><span>Done</span></button>
      </div>
    </div>
  );
}
