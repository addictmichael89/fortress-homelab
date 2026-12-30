import { Clapperboard, ImagePlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { filmHome } from "../lib/film";
import { useSound } from "../lib/sound";
import { set, toast, useStudio } from "../lib/store";
import type { Spot } from "../lib/types";
import { cx, Slider } from "./bits";

/** Where the real one stands: a photo of the place, and a ring round it. Then Jeebes builds it on film and the film ends there. */
export function HomeFilm() {
  const p = useStudio((s) => s.scene?.project), box = useRef<HTMLDialogElement>(null), [photo, setPhoto] = useState<number | null>(null), [spot, setSpot] = useState<Spot>({ x: 0.5, y: 0.5, r: 0.14 }), [placed, setPlaced] = useState(false), [busy, setBusy] = useState(false), [music, setMusic] = useState(true), tunes = useSound((s) => s.tunes);
  const close = () => set({ dialog: null }), id = p?.project_id;
  useEffect(() => { box.current?.showModal(); if (id) void api.home(id).then((h) => { setPhoto(h.photo); if (h.spot) { setSpot(h.spot); setPlaced(true); } }).catch(() => {}); }, [id]);
  if (!p || !id) return null;
  const take = async (f?: File) => { if (!f) return; setBusy(true); try { setPhoto((await api.keepHome(id, f)).photo); setPlaced(false); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); } };
  const point = (e: React.PointerEvent<HTMLDivElement>) => { if (e.type === "pointermove" && !e.buttons) return; const r = e.currentTarget.getBoundingClientRect(), in1 = (v: number) => Math.min(1, Math.max(0, v)); setSpot((s) => ({ ...s, x: in1((e.clientX - r.left) / r.width), y: in1((e.clientY - r.top) / r.height) })); setPlaced(true); };
  const go = () => { const t = music && tunes.length ? tunes[Math.floor(Math.random() * tunes.length)].file : null; void filmHome(spot, t).catch((e) => toast((e as Error).message, true)); };
  return (
    <dialog ref={box} className="dialog homefilm" onClose={close} onClick={(e) => { if (e.target === box.current) close(); }}>
      <div className="dbody">
        <header><h2>On film</h2><button className="round" aria-label="Close" onClick={close}><X size={18} /></button></header>
        {photo ? <div className="where" onPointerDown={point} onPointerMove={point}><img src={`/api/projects/${id}/home.jpg?${photo}`} alt="Where the real one stands" draggable={false} />{placed && <i style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${spot.r * 200}%` }} />}</div>
          : <label className="nophoto"><ImagePlus size={34} /><b>{busy ? "One moment" : "Add a photo of where the real one stands"}</b><input type="file" accept="image/*" className="unseen" onChange={(e) => void take(e.target.files?.[0])} /></label>}
        {photo && <><p>{placed ? "Drag the ring onto the real one and make it as wide" : "Tap the real one on your photo"}</p>
          {placed && <Slider label="Ring" value={spot.r} min={0.03} max={0.5} step={0.005} show={`${Math.round(spot.r * 200)}%`} onChange={(r) => setSpot((s) => ({ ...s, r }))} />}</>}
        <footer>{photo && <label className="btn"><ImagePlus size={14} />{busy ? "One moment" : "Other photo"}<input type="file" accept="image/*" className="unseen" onChange={(e) => void take(e.target.files?.[0])} /></label>}
          <label className="switch"><input type="checkbox" checked={music} onChange={(e) => setMusic(e.target.checked)} /><i />Music</label>
          <button className={cx("btn go")} disabled={!photo || !placed || busy} onClick={go}><Clapperboard size={15} />Film it</button></footer>
      </div>
    </dialog>
  );
}
