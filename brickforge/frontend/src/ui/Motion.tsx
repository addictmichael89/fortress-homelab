import { Clapperboard, Diamond, Download, Eraser, Pause, Play, Sparkles, X } from "lucide-react";
import { useEffect, useMemo } from "react";
import { closeMotion, get, openMotion, set, setClip, shootFilm, useStudio } from "../lib/store";
import type { Joint, Track } from "../lib/types";
import { angle, showOff } from "../viewport/pose";
import { TRAVEL } from "../lib/where";
import { cx, Slider } from "./bits";

const KIND = { wheel: "Wheel", rotor: "Rotor", hinge: "Hinge", turn: "Turns freely" };

function change(joint: string, fn: (t: Track) => Track) {
  const m = get().moving;
  if (!m) return;
  const old = m.clip.tracks.find((t) => t.joint === joint) ?? { joint, turns: 0, keys: [] }, now = fn(old);
  const rest = m.clip.tracks.filter((t) => t.joint !== joint);
  setClip({ ...m.clip, tracks: now.turns || now.keys.length ? [...rest, now] : rest });
}
const near = (a: number, b: number) => Math.abs(a - b) < 0.05;
const put = (joint: string, t: number, deg: number) => change(joint, (k) => ({ ...k, keys: [...k.keys.filter((x) => !near(x.t, t)), { t: Math.round(t * 100) / 100, deg }].sort((a, b) => a.t - b.t) }));

function Row({ j }: { j: Joint }) {
  const track = useStudio((s) => s.moving?.clip.tracks.find((t) => t.joint === j.id)), time = useStudio((s) => s.time), seconds = useStudio((s) => s.moving?.clip.seconds ?? 6);
  const free = j.low <= -180 && j.high >= 180, deg = track ? angle({ ...track, turns: 0 }, time, seconds) : 0, here = track?.keys.some((k) => near(k.t, time));
  const name = j.name.replace(/^\S+ - /, "");
  return (
    <div className="joint" onPointerEnter={() => set({ picked: new Set(j.bricks) })} onPointerLeave={() => set({ picked: new Set() })}>
      <header><button className="name" title={j.name}>{name[0]?.toUpperCase() + name.slice(1)}</button><small>{KIND[j.kind]}</small>
        <button className={cx("tiny key", here && "on")} title={here ? "Remove this key" : "Set a key here"} onClick={() => (here ? change(j.id, (k) => ({ ...k, keys: k.keys.filter((x) => !near(x.t, time)) })) : put(j.id, time, Math.round(deg)))}><Diamond size={13} fill={here ? "currentColor" : "none"} /></button></header>
      <Slider label={`${name} angle`} value={Math.round(deg)} min={j.low} max={j.high} step={1} show={`${Math.round(deg)}°`} onChange={(v) => { set({ rolling: false }); put(j.id, time, v); }} />
      {free && <Slider label={`${name} spin`} value={track?.turns ?? 0} min={-30} max={30} step={1} show={`${track?.turns ?? 0}×`} onChange={(turns) => change(j.id, (k) => ({ ...k, turns }))} />}
    </div>
  );
}

export function Motion() {
  const moving = useStudio((s) => s.moving), pid = useStudio((s) => s.scene?.project.project_id);
  useEffect(() => { void openMotion(); return closeMotion; }, [pid]);
  if (!pid) return <p className="empty">Open a build to move it.</p>;
  if (!moving) return <p className="empty"><i className="spin" /> Finding what can move</p>;
  if (!moving.joints.length) return <p className="empty">{TRAVEL ? "Nothing in this build can turn. Drop in a car, a plane or a digger from Objects." : "Nothing in this build can turn. Wheels, hinges, clips and round axles can."}</p>;
  return (
    <div>
      <div className="motionbar"><button className="btn go" onClick={() => { setClip(showOff(moving.joints)); set({ time: 0, rolling: true, picked: new Set() }); }}><Sparkles size={13} />Show off</button>
        <button className="btn" onClick={() => { setClip({ seconds: 6, orbit: 0, tracks: [] }); set({ rolling: false, time: 0 }); }}><Eraser size={13} />Clear</button></div>
      {moving.joints.map((j) => <Row key={j.id} j={j} />)}
    </div>
  );
}

export function Timeline() {
  const moving = useStudio((s) => s.moving)!, time = useStudio((s) => s.time), rolling = useStudio((s) => s.rolling), film = useStudio((s) => s.film);
  const { clip } = moving, keys = useMemo(() => [...new Set(clip.tracks.flatMap((t) => t.keys.map((k) => k.t)))], [clip]);
  const scrub = (e: React.PointerEvent<HTMLDivElement>) => { const r = e.currentTarget.getBoundingClientRect(); set({ rolling: false, time: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * clip.seconds }); };
  return (
    <>
      <div className="timeline">
        <div className="controls">
          <button className="play" title="Play (space)" onClick={() => set({ rolling: !rolling })}>{rolling ? <Pause size={15} /> : <Play size={15} />}</button>
          <span className="mono">{time.toFixed(1)}s</span>
          <Slider label="Length" value={clip.seconds} min={1} max={30} step={0.5} show={`${clip.seconds}s`} onChange={(seconds) => setClip({ ...clip, seconds, tracks: clip.tracks.map((t) => ({ ...t, keys: t.keys.map((k) => ({ ...k, t: (k.t / clip.seconds) * seconds })) })) })} />
          <Slider label="Orbit" value={clip.orbit} min={-360} max={360} step={45} show={`${clip.orbit}°`} onChange={(orbit) => setClip({ ...clip, orbit })} />
          <span className="grow" />{!TRAVEL && <button className="btn" disabled={!!film && !film.url} title="Render this clip photoreal" onClick={() => void shootFilm()}><Clapperboard size={14} />Film</button>}
        </div>
        <div className="track" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); scrub(e); }} onPointerMove={(e) => { if (e.buttons) scrub(e); }}>
          {Array.from({ length: Math.ceil(clip.seconds) }, (_, k) => <em key={k} style={{ left: `${(k / clip.seconds) * 100}%` }}>{k}</em>)}
          {keys.map((t) => <i key={t} style={{ left: `${(t / clip.seconds) * 100}%` }} />)}<b style={{ left: `${(time / clip.seconds) * 100}%` }} />
        </div>
      </div>
    </>
  );
}

export function Reel() {
  const film = useStudio((s) => s.film);
  if (!film) return null;
  return (
    <div className="reel">
      {film.url ? <><video src={film.url} controls autoPlay loop muted /><div><a className="btn" href={film.url} download="brickforge.mp4"><Download size={13} />Save</a><button className="btn" onClick={() => set({ film: null })}><X size={13} />Close</button></div></>
        : <div><Clapperboard size={14} /><span className="bar"><i style={{ width: `${(film.done / Math.max(1, film.of)) * 100}%` }} /></span><span className="mono">{film.done}/{film.of}</span></div>}
    </div>
  );
}
