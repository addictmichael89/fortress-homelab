// The bar for building it yourself: the bricks in line, and every way to see where they go.
import { Expand, FastForward, Focus, Hand as Grip, ScanEye, Undo2, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { handClear, handFlow, handGo, handLook, handUndo, leaveHand, takeBrick, useHand } from "../lib/hand";
import { brick, set, useStudio } from "../lib/store";
import { cx } from "./bits";
import { BrickPicture } from "./Picture";

export function HandBuild() {
  const h = useHand(), explode = useStudio((s) => s.explode), row = useRef<HTMLDivElement>(null);
  useEffect(() => { row.current?.scrollTo({ left: 0, behavior: "smooth" }); }, [h.laid]);
  const wait = [...new Set(h.missing)], line = [...wait.filter((id) => !h.next.includes(id)), ...h.next], first = brick(wait[0]);
  if (h.loading) return <div className="handbar"><div className="say"><span className="bricks"><i /><i /><i /></span>Laying out your bricks</div></div>;
  const say = !h.held ? "Tap a brick to pick it up" : h.ready ? (h.near ? "Let go to click it in" : `Bring it to the glowing spot`) : `Not yet. First the ${first?.name.split(" (")[0].split(" with ")[0].toLowerCase() ?? "one before it"}`;
  return (
    <div onClickCapture={(e) => { if (e.detail) (e.target as HTMLElement).closest("button")?.blur(); }} className={cx("handbar", h.held && !h.ready && "wrong", h.near && "near")}>
      <div className="say" role="status"><b>{say}</b><span className="mono">{h.laid} of {h.all}</span></div>
      <div className="meter"><i style={{ width: `${(h.laid / Math.max(1, h.all)) * 100}%` }} /></div>
      <div className="tray" ref={row} onWheel={(e) => { if (row.current && !e.deltaX) row.current.scrollLeft += e.deltaY; }}>
        {line.map((id, k) => { const b = brick(id); return b && <button key={id} data-tray={k} className={cx("piece", id === h.next[0] && "first", id === h.held && "held", wait.includes(id) && "need")} aria-pressed={id === h.held} aria-label={`Pick up ${b.name}`} title={b.name} onClick={() => takeBrick(id)}><BrickPicture ldraw={b.ldraw} color={b.color} size={id === h.next[0] ? 62 : 50} /></button>; })}
      </div>
      <div className="line">
        <button className="tool" disabled={!h.held && !h.laid} title={h.held ? "Put it back (Esc)" : "Take the last one off (Backspace)"} onClick={handUndo}><Undo2 size={17} /><span>{h.held ? "Back" : "Undo"}</span></button>
        <button className={cx("tool", explode > 0 && "on")} aria-pressed={explode > 0} title="Pull it apart to see inside (E)" onClick={() => set({ explode: explode > 0 ? 0 : 0.6 })}><Expand size={17} /><span>Explode</span></button>
        <button className={cx("tool", h.clear && "on")} aria-pressed={h.clear} title="See through what stands in the way (X)" onClick={handClear}><ScanEye size={17} /><span>X-ray</span></button>
        <button className="tool" title="Look at the spot (F)" onClick={handLook}><Focus size={17} /><span>Look</span></button>
        <button className={cx("tool", h.flow && "on")} aria-pressed={h.flow} title="Hand me the next brick by itself" onClick={handFlow}><FastForward size={17} /><span>Auto</span></button>
        <button className="tool y" title="Take the next brick, or put this one in (space)" onClick={handGo}><Grip size={17} /><span>{h.held && h.ready ? "Put it in" : "Next"}</span></button>
        <button className="tool" title="Stop. You can go on later" aria-label="Stop building" onClick={leaveHand}><X size={17} /></button>
      </div>
    </div>
  );
}
