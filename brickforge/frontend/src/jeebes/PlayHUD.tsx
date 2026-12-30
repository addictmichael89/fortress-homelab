// Play mode button and HUD: floating stick + action buttons on phone, Back to building beside controls.
import { ArrowDown, ArrowUp, Feather, Footprints, X } from "lucide-react";
import { useRef, useState } from "react";
import { play } from "../lib/sound";
import { useStudio } from "../lib/store";
import { cx } from "../ui/bits";
import { useJeebes } from "./Jeebes";
import { QuestHUD } from "./QuestHUD";
import { useCity } from "../lib/city";
import { useQuest } from "./quest";
import { enter, leave, playInput, toggleFly, usePlay } from "./play";

function Stick() {
  const ref = useRef<HTMLDivElement>(null);
  const pid = useRef<number | null>(null);
  const [knob, setKnob] = useState({ x: 0, y: 0 });
  const maxR = 34;

  const move = (clientX: number, clientY: number) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const cx0 = r.left + r.width / 2;
    const cy0 = r.top + r.height / 2;
    let dx = clientX - cx0;
    let dy = clientY - cy0;
    const d = Math.hypot(dx, dy);
    if (d > maxR) {
      dx = (dx / d) * maxR;
      dy = (dy / d) * maxR;
    }
    setKnob({ x: dx, y: dy });
    playInput.stickX = dx / maxR;
    playInput.stickY = -dy / maxR;
  };

  const reset = () => {
    pid.current = null;
    setKnob({ x: 0, y: 0 });
    playInput.stickX = 0;
    playInput.stickY = 0;
  };

  return (
    <div
      ref={ref}
      className="stick"
      role="application"
      aria-label="Move stick"
      onPointerDown={(e) => {
        if (pid.current !== null) return;
        pid.current = e.pointerId;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e.clientX, e.clientY);
      }}
      onPointerMove={(e) => {
        if (pid.current === e.pointerId) move(e.clientX, e.clientY);
      }}
      onPointerUp={(e) => {
        if (pid.current === e.pointerId) reset();
      }}
      onPointerCancel={(e) => {
        if (pid.current === e.pointerId) reset();
      }}
    >
      <span className="stick-knob" style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }} />
    </div>
  );
}

export function PlayHUD() {
  const on = usePlay((s) => s.on);
  const fly = usePlay((s) => s.fly);
  const ready = useStudio((s) => !s.opening && s.settled && s.looks.size > 0);
  const city = useCity((s) => s.on);
  const mapping = useJeebes((s) => s.mapping);
  const quest = useQuest(), driving = quest.stage === "drive" && (quest.rolls || quest.flies), up = driving ? quest.flies : true, down = driving ? quest.flies : fly;

  if (!ready) return null;

  if (!on) {
    if (mapping) return null;
    return (
      <button
        className="jcall playbtn"
        title="Play as Jeebes"
        aria-label="Play as Jeebes"
        onClick={() => {
          play("boing");
          enter();
        }}
      >
        <Footprints size={20} />
      </button>
    );
  }

  return (
    <div className="playhud">
      {!city && <QuestHUD />}
      <div className="playtouch">
        <Stick />
      </div>
      <div className="playright">
        <div className="playkeys">
          <span>WASD {driving ? "drive" : "move"}</span>
          <span>Shift run</span>
          {up && <span>Space {down ? "up" : "jump"}</span>}
          {down && <span>C down</span>}
          {!driving && <span>F fly</span>}
          {(quest.stage === "find" || quest.stage === "carry") && <span>E {quest.stage === "find" ? "quick grab" : "put it on"}</span>}
          <span>Esc back</span>
        </div>
        <div className="playrow">
          <button
            className="btn playbtn-back"
            aria-label="Back to building"
            onClick={() => {
              play("tap");
              leave();
            }}
          >
            <X size={17} />
            <span>Back to building</span>
          </button>
          {!driving && <button
            className={cx("btn playbtn-fly playtouchbtn", fly && "on")}
            aria-label="Fly"
            aria-pressed={fly}
            onClick={toggleFly}
          >
            <Feather size={18} />
            <span>Fly</span>
          </button>}
        </div>
        <div className="playrow playtouchbtns">
          {down && (
            <button
              className="btn playbtn-down"
              aria-label="Down"
              onPointerDown={() => { playInput.touchDown = true; }}
              onPointerUp={() => { playInput.touchDown = false; }}
              onPointerCancel={() => { playInput.touchDown = false; }}
              onPointerLeave={() => { playInput.touchDown = false; }}
            >
              <ArrowDown size={19} />
              <span>Down</span>
            </button>
          )}
          {up && <button
            className="btn playbtn-jump"
            aria-label="Jump"
            onPointerDown={() => { playInput.touchJump = true; }}
            onPointerUp={() => { playInput.touchJump = false; }}
            onPointerCancel={() => { playInput.touchJump = false; }}
            onPointerLeave={() => { playInput.touchJump = false; }}
          >
            <ArrowUp size={19} />
            <span>{down ? "Up" : "Jump"}</span>
          </button>}
        </div>
      </div>
    </div>
  );
}
