import { useSilly } from "./Thinking";
import { Jeebes } from "../jeebes/Jeebes";
import { PlayHUD } from "../jeebes/PlayHUD";
import { useCity } from "../lib/city";
import { CityUI } from "./City";
import { ArrowDownToLine, Blocks, Camera, Check, ChevronFirst, Clapperboard, ChevronLast, ChevronLeft, ChevronRight, Download, Expand, Focus, Hand, ListOrdered, Move, Move3d, Pause, Play, Redo2, RefreshCw, RotateCw, StepForward, Trash2, Undo2, Ungroup, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { assemble, pauseAssembly, setTempo, stopAssembly, brick, cancelCarry, dropNext, dropNoMore, dropRest, get, grab, keepPhoto, lastStep, remove, rotate, set, shoot, travel, useStudio, view } from "../lib/store";
import { api } from "../lib/api";
import { begun, startHand, useHand } from "../lib/hand";
import { HandBuild } from "./HandBuild";
import { TRAVEL } from "../lib/where";
import { BrickPicture } from "./Picture";
import { cx, Dot, Slider } from "./bits";
import { Bubble, Composer, Verdict } from "./Chat";
import { Reel, Timeline } from "./Motion";

function Player() {
  const scene = useStudio((s) => s.scene), step = useStudio((s) => s.step), playing = useStudio((s) => s.playing);
  const last = lastStep(scene), now = step ?? last;
  useEffect(() => {
    if (!playing) return;
    const n = scene?.bricks.filter((b) => b.step === now).length ?? 0;
    const t = setTimeout(() => { const s = get(), at = s.step ?? last; if (at >= last) set({ playing: false, step: null }); else set({ step: at + 1 }); }, 650 + Math.min(n * 55, 1100));
    return () => clearTimeout(t);
  }, [playing, now, last, scene]);
  if (!scene || last < 2) return null;
  const to = (n: number) => set({ step: n >= last ? null : Math.max(1, n), playing: false });
  return (
    <div className="player">
      <button className="tiny" title="First step" onClick={() => to(1)}><ChevronFirst size={15} /></button>
      <button className="tiny" title="Step back ([)" onClick={() => to(now - 1)}><ChevronLeft size={15} /></button>
      <button className="play" title="Play the build (space)" onClick={() => set((s) => (s.playing ? { playing: false } : { playing: true, step: s.step === null ? 1 : s.step }))}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
      <button className="tiny" title="Next step (])" onClick={() => to(now + 1)}><ChevronRight size={15} /></button>
      <button className="tiny" title="Finished build" onClick={() => to(last)}><ChevronLast size={15} /></button>
      <input type="range" aria-label="Build step" min={1} max={last} value={now} style={{ "--at": `${((now - 1) / Math.max(1, last - 1)) * 100}%` } as React.CSSProperties} onChange={(e) => to(+e.target.value)} />
      <span className="mono">{now}/{last}</span>
      <button className="tiny" title="Close" aria-label="Close the steps" onClick={() => set({ steering: false, playing: false, step: null })}><X size={15} /></button>
    </div>
  );
}

/** What is being dropped piece by piece: the brick that comes next, one tap at a time or by itself. */
function Dropper() {
  const waiting = useStudio((s) => s.waiting), raining = useStudio((s) => s.raining), saving = useStudio((s) => s.saving), all = useStudio((s) => s.queued), b = brick(waiting[0]), done = all - waiting.length;
  useEffect(() => { if (!raining) return; const t = setInterval(dropNext, Math.min(420, Math.max(110, 60000 / all))); return () => clearInterval(t); }, [raining, all]);
  return (
    <div className="dropper">
      <div className="line">{b && <BrickPicture ldraw={b.ldraw} color={b.color} size={52} />}<span>{b?.name ?? "…"}<small className="mono">{done} of {all} down</small></span>
        <button className="tiny" title={raining ? "Pause" : "Drop them one after another"} onClick={() => set({ raining: !raining })}>{raining ? <Pause size={15} /> : <Play size={15} />}</button>
        <button className="btn go" title="Drop the next brick (space)" onClick={dropNext}><ArrowDownToLine size={15} />Drop</button></div>
      <div className="meter"><i style={{ width: `${(done / Math.max(1, all)) * 100}%` }} /></div>
      <div className="line"><button className="btn" onClick={dropRest}>Drop the rest</button><button className="btn" disabled={saving} title="Keep it as it is now; the other bricks go back to the shelf" onClick={() => void dropNoMore()}>Leave it like this</button></div>
    </div>
  );
}

/** The build putting itself together: the bricks of this spurt, how far it is, and the hand brake. */
const PACE = [0.5, 1, 2, 4];
/** The bricks that go in now, three at a time: they drop into the corner and make room for the next. */
function Coming({ ids }: { ids: string[] }) {
  const [from, setFrom] = useState(0);
  useEffect(() => { setFrom(0); if (ids.length <= 3) return; const t = setInterval(() => setFrom((f) => (f + 1) % ids.length), 900); return () => clearInterval(t); }, [ids]);
  const some = ids.length <= 3 ? ids : [0, 1, 2].map((k) => ids[(from + k) % ids.length]);
  return <div className="coming" aria-hidden="true">{some.map((id) => { const b = brick(id); return b && <BrickPicture key={id} ldraw={b.ldraw} color={b.color} size={40} />; })}</div>;
}
function Assembler() {
  const a = useStudio((s) => s.assembly), filming = useStudio((s) => s.filming), tempo = useStudio((s) => s.tempo);
  if (!a) return null;
  return (
    <div className="assembler">
      <button className="round" title={a.paused ? "Go on (space)" : "Pause after this spurt (space)"} aria-label={a.paused ? "Go on" : "Pause"} onClick={pauseAssembly}>{a.paused ? <Play size={15} fill="currentColor" /> : <Pause size={15} />}</button>
      <div className="far"><span className="mono">{filming && <i className="rec" />}{a.paused ? "Paused, " : ""}{a.down} of {a.all}</span><div className="meter"><i style={{ width: `${(a.down / Math.max(1, a.all)) * 100}%` }} /></div></div>
      <button className="pace mono" title="How fast it is built" aria-label={`Speed ${tempo.toFixed(1)}x, tap for the next one`} onClick={() => setTempo(PACE.find((p) => p > tempo + 0.01) ?? PACE[0])}>{+tempo.toFixed(1)}x</button>
      <button className="tiny" title="Stop. It can go on from here later" aria-label="Stop assembling" onClick={stopAssembly}><X size={15} /></button>
    </div>
  );
}

function Shot() {
  const shot = useStudio((s) => s.shot), mode = useStudio((s) => s.mode), shooting = useStudio((s) => s.shooting), pid = useStudio((s) => s.scene?.project.name);
  if (mode !== "cycles") return null;
  return (
    <>
      {shot && <img key={shot.url} className="shot" src={shot.url} alt="Photoreal picture of the build" />}
      <div className="shotbar">
        {shooting && <i className="spin" />}<span className="mono">{shooting ? (shot ? "refining" : "exposing") : (shot?.note ?? "Move to take a picture")}</span>
        <button className="btn" disabled={shooting} title="A finer picture that takes longer" onClick={() => void shoot(320)}><Camera size={13} />Fine</button>
        {shot && !shooting && <a className="btn" href={shot.url} download={`${pid ?? "build"}.webp`}><Download size={13} />Save</a>}
      </div>
    </>
  );
}

/** The pill over the scene: only what can be done right now. It grows with the choices, and scrolls sideways when they do not fit. */
function Tools() {
  const scene = useStudio((s) => s.scene), n = useStudio((s) => s.picked.size), explode = useStudio((s) => s.explode), gizmo = useStudio((s) => s.gizmo), steering = useStudio((s) => s.steering), moving = useStudio((s) => !!s.moving), mode = useStudio((s) => s.mode);
  const id = scene?.project.project_id, rev = scene?.rev, mine = begun(id, rev), [half, setHalf] = useState(false);
  useEffect(() => { let on = true; setHalf(false); if (id) void api.assembly(id).then((a) => on && setHalf(!!a && a.rev === rev && a.state !== "done" && a.at > 0 && a.at < a.of)).catch(() => {}); return () => { on = false; }; }, [id, rev]);
  const box = useRef<HTMLDivElement>(null), [more, setMore] = useState("");
  const fit = () => { const e = box.current; if (e) setMore(e.scrollWidth - e.clientWidth < 4 ? "" : e.scrollLeft < 4 ? "end" : e.scrollLeft > e.scrollWidth - e.clientWidth - 4 ? "start" : "both"); };
  useEffect(() => { fit(); const o = new ResizeObserver(fit); if (box.current) { o.observe(box.current); o.observe(box.current.parentElement!); } return () => o.disconnect(); });
  if (!scene) return null;
  const draft = scene.project.status === "draft", some = scene.bricks.length > 0, pick = n > 0 && draft, last = lastStep(scene);
  const T = ({ name, tip, icon: I, on, act, hot }: { name: string; tip?: string; icon: typeof Move; on?: boolean; act: () => void; hot?: string }) => <button className={cx("tool", on && "on", hot)} title={tip ?? name} aria-pressed={on} onClick={act}><I size={17} /><span>{name}</span></button>;
  if (!some && !(draft && (scene.parent || scene.redo))) return null;
  return (
    <div className={cx("tools", more && `more-${more}`)}><div className="strip" ref={box} onScroll={fit} onWheel={(e) => { if (box.current && !e.deltaX) box.current.scrollLeft += e.deltaY; }}>
      {pick && <><T name="Grab" tip="Grab (G)" icon={Move} act={() => void grab()} hot="y" /><T name="Turn" tip="Turn (R)" icon={RotateCw} act={rotate} /><T name="Handles" tip="Move handles (W)" icon={Move3d} on={gizmo} act={() => set({ gizmo: !gizmo })} />
        {n === 1 && <T name="Swap" tip="Swap it for another brick (S)" icon={RefreshCw} act={() => set((s) => ({ right: true, side: "details", swapping: s.swapping + 1, ...(innerWidth <= 900 ? { left: false } : {}) }))} />}
        <T name="Remove" tip="Remove (X)" icon={Trash2} act={remove} hot="r" /></>}
      {n > 0 && <><T name="Look" tip="Look at it (F)" icon={Focus} act={() => view.it?.frameSelected()} /><T name="Done" tip="Let go (Esc)" icon={Check} act={() => set({ picked: new Set(), gizmo: false })} /><span className="cut" /></>}
      {draft && scene.parent && <T name="Undo" tip="Undo (Ctrl+Z)" icon={Undo2} act={() => void travel(scene.parent)} />}
      {draft && scene.redo && <T name="Redo" tip="Redo (Ctrl+Shift+Z)" icon={Redo2} act={() => void travel(scene.redo)} />}
      {some && !n && <T name="Center" tip="Show all of it (F)" icon={Focus} act={() => view.it?.frameAll()} />}
      {some && !moving && <T name="Explode" tip="Explode (E)" icon={Expand} on={explode > 0} act={() => set({ explode: explode > 0 ? 0 : 1 })} />}
      {explode > 0 && <Slider label="Explode" value={explode} onChange={(v) => set({ explode: v })} />}
      {some && !moving && !n && <T name={mine ? "Keep building" : "Build it"} tip={mine ? `Go on building it yourself: ${mine} bricks are in` : "Build it yourself, brick by brick"} icon={Hand} act={() => void startHand()} hot="g" />}
      {some && !moving && !n && mine > 0 && <T name="Start over" tip="Build it yourself from the first brick" icon={ChevronFirst} act={() => void startHand(true)} />}
      {some && !moving && !n && <T name="Assemble" tip="Take it apart and watch it being put together again" icon={Blocks} act={() => void assemble(true)} hot="y" />}
      {some && !moving && !n && half && <T name="Go on" tip="Go on building where it stopped" icon={StepForward} act={() => void assemble()} />}
      {some && !moving && !n && <T name="Take apart" tip="Lay all its bricks on the table" icon={Ungroup} act={() => void assemble(true, true)} />}
      {some && !moving && !n && !TRAVEL && <T name="Film" tip="Jeebes builds it on film, and the film ends where the real one stands" icon={Clapperboard} act={() => set({ dialog: "home" })} />}
      {last > 1 && !moving && <T name="Steps" tip="Build it step by step" icon={ListOrdered} on={steering} act={() => set({ steering: !steering, playing: false, step: steering ? null : 1 })} />}
      {some && mode !== "cycles" && <T name="Photo" tip={TRAVEL ? "Save a photo" : "Photoreal picture (4)"} icon={Camera} act={() => { if (TRAVEL) return keepPhoto(); set({ mode: "cycles" }); void shoot(); }} />}
    </div></div>
  );
}

const NONE: string[] = [];
const Building = () => <Coming ids={useStudio((s) => s.assembly?.ids ?? NONE)} />;
const Silly = () => <>{useSilly()}</>;
export function Center() {
  const scene = useStudio((s) => s.scene), carrying = useStudio((s) => s.carrying), loading = useStudio((s) => s.loading), settled = useStudio((s) => s.settled), hover = useStudio((s) => s.hover), moving = useStudio((s) => !!s.moving), waiting = useStudio((s) => s.waiting.length > 0), building = useStudio((s) => !!s.assembly), steering = useStudio((s) => s.steering || s.step !== null), chatting = useStudio((s) => s.right && s.side === "chat");
  const cityOn = useCity((s) => s.on);
  const h = brick(hover), byHand = useHand((s) => s.on);
  if (cityOn) {
    return (
      <>
        <CityUI />
        <PlayHUD />
      </>
    );
  }
  return (
    <>
      <Shot />
      <Reel />
      {!carrying && !building && !byHand && <Tools />}
      {carrying && <div className="carry">{carrying.title && <b>{carrying.title}</b>}<span>{matchMedia("(pointer: coarse)").matches ? "Tap" : "Click"} where it goes</span><button className="btn" title="Turn (R)" onClick={rotate}><RotateCw size={14} />Turn</button><button className="btn" title="Cancel (Esc)" onClick={cancelCarry}><X size={14} />Cancel</button></div>}
      {!carrying && !byHand && h && <div className="tip"><Dot color={h.color} size={11} />{h.name}{!TRAVEL && <small>{h.set ?? "to buy"}</small>}</div>}
      {loading && <div className="loading"><span className="bricks big"><i /><i /><i /></span><b><Silly /></b><span className="bar"><i style={{ width: `${(loading.done / Math.max(1, loading.all)) * 100}%` }} /></span></div>}
      {!scene && !loading && settled && <div className="blank"><button className="bigbtn r" onClick={() => set({ dialog: "new" })}><Play size={22} fill="currentColor" />Start building</button></div>}
      <Jeebes />
      <PlayHUD />
      {building && <Building />}{!TRAVEL && !chatting && !building && !byHand && <Bubble />}
      <div className="bottom">{byHand ? <HandBuild /> : building ? <Assembler /> : waiting ? <Dropper /> : moving ? <Timeline /> : steering ? <Player /> : null}{!TRAVEL && !chatting && !waiting && !building && !byHand && <><Verdict /><Composer slim /></>}</div>
    </>
  );
}
