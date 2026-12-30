// The quest on the screen: a round map with the way to the next piece, one big button, and the buttons for what moves.
import { CarFront, Hammer, Hand, LogOut, Navigation, RefreshCcw, RotateCcw } from "lucide-react";
import { useEffect, useRef } from "react";
import { LDU } from "../viewport/parts";
import { BrickPicture } from "../ui/Picture";
import { cx } from "../ui/bits";
import { drive, pressKnob, questGo, radar, startQuest, stopQuest, turnAround, useQuest } from "./quest";

const SIZE = 128;
/** What is ahead of him is up on it. */
function Radar() {
  const canvas = useRef<HTMLCanvasElement>(null), arrow = useRef<HTMLSpanElement>(null), far = useRef<HTMLElement>(null);
  useEffect(() => {
    let id = 0, last = 0; const ink = canvas.current!.getContext("2d")!, sharp = Math.min(2, devicePixelRatio || 1); canvas.current!.width = canvas.current!.height = SIZE * sharp; ink.scale(sharp, sharp);
    const draw = (now: number) => {
      id = requestAnimationFrame(draw); if (now - last < 45) return; last = now;
      const r = radar(); if (!r) return;
      const step = 42 * LDU * r.size, fx = Math.sin(r.look), fz = Math.cos(r.look), m = SIZE / 2, me = r.car ?? r.him, way = r.goal ? Math.hypot(r.goal.x - me.x, r.goal.z - me.z) : 0;
      const wide = Math.max(12 * step, way * 1.25, r.car ? Math.hypot(r.box.max.x - r.box.min.x, r.box.max.z - r.box.min.z) * 2 : 0), k = (m - 8) / wide;
      const on = (x: number, z: number) => { const dx = x - me.x, dz = z - me.z; return [m + (dz * fx - dx * fz) * k, m - (dx * fx + dz * fz) * k] as const; };
      ink.clearRect(0, 0, SIZE, SIZE); ink.save(); ink.beginPath(); ink.arc(m, m, m - 2, 0, Math.PI * 2); ink.clip(); ink.fillStyle = "#3f8f3a"; ink.fillRect(0, 0, SIZE, SIZE);
      ink.strokeStyle = "#ffffff30"; ink.lineWidth = 1; for (const q of [0.33, 0.66]) { ink.beginPath(); ink.arc(m, m, m * q, 0, Math.PI * 2); ink.stroke(); }
      const { min, max } = r.box; ink.beginPath(); for (const [x, z] of [[min.x, min.z], [max.x, min.z], [max.x, max.z], [min.x, max.z]]) ink.lineTo(...on(x, z)); ink.closePath(); ink.fillStyle = "#e3000b"; ink.strokeStyle = "#fff"; ink.lineWidth = 2; if (!r.car) ink.fill(); ink.stroke();          // once he drives off, only its parking spot is left
      if (r.goal) {
        const [x, y] = on(r.goal.x, r.goal.z); ink.setLineDash([5, 5]); ink.strokeStyle = "#ffcf00"; ink.lineWidth = 3.5; ink.beginPath(); ink.moveTo(m, m); ink.lineTo(x, y); ink.stroke(); ink.setLineDash([]);
        ink.beginPath(); ink.arc(x, y, 6 + 1.6 * Math.sin(now / 160), 0, Math.PI * 2); ink.fillStyle = "#ffcf00"; ink.strokeStyle = "#231a00"; ink.lineWidth = 2; ink.fill(); ink.stroke();
        if (arrow.current) arrow.current.style.transform = `rotate(${Math.atan2(x - m, m - y)}rad)`;
        if (far.current) far.current.textContent = `${Math.max(0, Math.round(way / step))} steps`;
      }
      ink.beginPath(); ink.moveTo(m, m - 8); ink.lineTo(m + 6, m + 6); ink.lineTo(m, m + 3); ink.lineTo(m - 6, m + 6); ink.closePath(); ink.fillStyle = "#fff"; ink.strokeStyle = "#231a00"; ink.lineWidth = 2; ink.fill(); ink.stroke(); ink.restore();
    };
    id = requestAnimationFrame(draw); return () => cancelAnimationFrame(id);
  }, []);
  const going = useQuest((s) => s.stage !== "drive");
  return <div className="qradar"><canvas ref={canvas} role="img" aria-label="Map to the next piece" />{going && <div className="qway"><span ref={arrow}><Navigation size={20} fill="currentColor" /></span><b ref={far} /></div>}</div>;
}

export function QuestHUD() {
  const q = useQuest();
  if (q.stage === "off") return (
    <div className="qstart">
      <button className="btn qgo" title="Fetch the pieces and build it" onClick={() => void startQuest()}><Hammer size={19} /><span>Be the builder</span></button>
      <button className="btn qdrive" title="Drive it and move its parts" onClick={() => void drive()}><CarFront size={19} /><span>Drive it</span></button>
    </div>
  );
  if (q.busy && !q.trips) return <div className="qcard"><b>{q.stage === "drive" ? "Finding what moves" : "Hiding the pieces"}</b></div>;
  if (q.stage === "drive") return (
    <>
      {(q.rolls || q.flies) && <Radar />}
      <div className="qpanel" role="group" aria-label="Moving parts">
        {q.knobs.map((k) => <button key={k.id} className={cx("btn qknob", k.on && "on")} aria-pressed={k.on} title={k.name} onClick={() => pressKnob(k.id)}>{k.spins && <RotateCcw size={16} />}<span>{k.name}</span></button>)}
        {(q.rolls || q.flies) && <button className="btn qknob" title="Its front is the other side" onClick={turnAround}><RefreshCcw size={16} /><span>Swap front</span></button>}
        <button className="btn qoff" onClick={stopQuest}><LogOut size={16} /><span>Get off</span></button>
      </div>
    </>
  );
  const name = q.what?.name.split(" (")[0].split(" with ")[0] ?? "";
  return (
    <>
      <Radar />
      <div className="qcard">
        {q.what && <BrickPicture ldraw={q.what.ldraw} color={q.what.color} size={46} />}
        <div role="status"><b>{q.stage === "find" ? `Find the ${name.toLowerCase()}` : "Now put it on"}</b><small>{q.what?.more ? `and ${q.what.more} more, ` : ""}trip {q.trip + 1} of {q.trips}</small><div className="meter"><i style={{ width: `${(q.trip / q.trips) * 100}%` }} /></div></div>
      </div>
      <div className="qstart">
        <button className={cx("btn", q.stage === "find" ? "qgo" : "qput")} disabled={q.busy} title="E" onClick={questGo}><Hand size={20} /><span>{q.stage === "find" ? "Quick grab" : "Put it on"}</span></button>
        {q.trip > 0 && q.stage === "find" && <button className="btn qagain" aria-label="Start over" title="Start over" onClick={() => void startQuest(true)}><RotateCcw size={17} /></button>}
        <button className="btn qoff" aria-label="Stop the quest" title="Stop. You can go on later" onClick={stopQuest}><LogOut size={17} /></button>
      </div>
    </>
  );
}
