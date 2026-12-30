import { Bot, Box, ChevronDown, Flame, Layers, Lock, MapPin, Menu, Music2, Sparkles, Search } from "lucide-react";
import { useCity } from "../lib/city";
import { set, useStudio } from "../lib/store";
import { useSound } from "../lib/sound";
import { TRAVEL } from "../lib/where";
import type { ViewMode } from "../lib/types";
import { Count, cx, Pop } from "./bits";
import { Builds, MusicPanel } from "./GameMenu";

const MODES: { id: ViewMode; name: string; icon: typeof Box }[] = [
  { id: "pbr", name: "Live", icon: Box }, { id: "core", name: "Core", icon: Layers }, { id: "stress", name: "Stress", icon: Flame }, { id: "cycles", name: "Photo", icon: Sparkles }].filter((m) => !TRAVEL || m.id === "pbr" || m.id === "core") as { id: ViewMode; name: string; icon: typeof Box }[];

/** One look tells it all: how many bricks, whose, and whether it stands. A press opens the details. */
function Health() {
  const scene = useStudio((s) => s.scene);
  if (!scene?.count.pieces) return null;
  const { count, physics } = scene, n = Math.max(1, count.pieces), faults = (physics.collisions?.length ?? 0) + (physics.floating?.length ?? 0) + (physics.unstable?.length ? 1 : 0);
  return (
    <button className={cx("health", physics.state)} title={TRAVEL ? "What is in this build" : `${count.from_anchor} from its own set${count.borrowed ? `, ${count.borrowed} borrowed` : ""}${count.missing ? `, ${count.missing} to buy` : ""}. ${physics.state === "ok" ? "It stands." : physics.state === "checking" ? "Checking whether it stands." : `${faults} faults.`}`} onClick={() => set({ right: true, side: "details", picked: new Set(), ...(innerWidth <= 900 ? { left: false } : {}) })}>
      <i className={cx("led", physics.state === "ok" ? "good" : physics.state === "trouble" ? "bad" : "wait")} />
      <Count n={count.pieces} /><small>bricks</small>
      {!TRAVEL && <span className="bar"><i style={{ width: `${(count.from_anchor / n) * 100}%` }} /><i style={{ width: `${(count.borrowed / n) * 100}%` }} className="lent" /><i style={{ width: `${(count.missing / n) * 100}%` }} className="gap" /></span>}
      {physics.state === "trouble" && <b className="gap">{faults} {faults === 1 ? "fault" : "faults"}</b>}
    </button>
  );
}

export function TopBar() {
  const p = useStudio((s) => s.scene?.project), mode = useStudio((s) => s.mode), live = useStudio((s) => s.live), asking = useStudio((s) => s.asking), talking = useStudio((s) => s.right && s.side === "chat"), playing = useSound((s) => s.playing);
  const cityOn = useCity((s) => s.on), city = useCity((s) => s.city);
  const M = MODES.find((m) => m.id === mode)!, any = useStudio((s) => !!s.scene?.bricks.length);
  return (
    <header className="top">
      <button className="brand" title="Menu" aria-label="Open the menu" onClick={() => set({ menu: true })}><span className={cx("logo", live && "live")}><i /><i /><Menu size={17} strokeWidth={3} /></span><span className="word">BrickForge</span></button>
      {cityOn ? (
        <>
          <span className="btn citytag"><MapPin size={15} /><span>{city?.name ?? "City"}</span></span>
          <div className="grow" />
          <Pop title="Music" align="right" className={cx("tunepop", playing && "playing")} button={<Music2 size={17} />}>{() => <MusicPanel />}</Pop>
        </>
      ) : (
        <>
          <Pop title="My builds" className="project" button={<>{p && p.status !== "draft" && <Lock size={13} />}<span>{p?.name ?? "Pick a build"}</span><ChevronDown size={14} /></>}>{(close) => <Builds close={close} />}</Pop>
          <button className="btn kitsbtn" title="Search and download kits" onClick={() => set({ dialog: "kits", menu: false })}><Search size={17} strokeWidth={2.6} /><span>Kits</span></button>
          <div className="grow" />
          <Health />
          {any && <div className="seg modes" role="group" aria-label="View">{MODES.map(({ id, name, icon: I }, k) => <button key={id} className={cx(mode === id && "on")} aria-pressed={mode === id} title={`${name} (${k + 1})`} onClick={() => set({ mode: id })}><I size={14} /><span>{name}</span></button>)}</div>}
          {any && <Pop title="View" className="modepop" align="right" button={<M.icon size={17} />}>{(close) => <div className="menu">{MODES.map(({ id, name, icon: I }) => <button key={id} className={cx("menunew", mode === id && "on")} onClick={() => { close(); set({ mode: id }); }}><I size={16} />{name}</button>)}</div>}</Pop>}
          <Pop title="Music" align="right" className={cx("tunepop", playing && "playing")} button={<Music2 size={17} />}>{() => <MusicPanel />}</Pop>
          {!TRAVEL && <button className={cx("btn go talkbtn", talking && "on")} aria-pressed={talking} title="AI builder" onClick={() => set(talking ? { right: false } : { right: true, side: "chat", ...(innerWidth <= 900 ? { left: false } : {}) })}>{asking ? <i className="spin" /> : <Bot size={17} />}<span className="long">AI builder</span></button>}
        </>
      )}
    </header>
  );
}
