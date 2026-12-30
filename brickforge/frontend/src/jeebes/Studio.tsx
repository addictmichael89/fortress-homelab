// Jeebes' studio: everything he can wear, on him while you choose.
import { Camera, Dices, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { shrink } from "../lib/photo";
import { play } from "../lib/sound";
import { toast, useStudio } from "../lib/store";
import type { Ghost } from "../lib/types";
import { TRAVEL } from "../lib/where";
import { cx } from "../ui/bits";
import { Picture } from "../ui/Picture";
import { type Beard, BEARDS, CALM, type Glasses, GLASSES, INKS, MARKS, PIERCINGS, type Shirt, SHIRTS } from "./face";
import { FIRST, type Look, Stage } from "./figure";
import { Chips, useJeebes, wardrobe, wear } from "./Jeebes";
import all from "./wardrobe.json";

const COLORS = [4, 320, 25, 484, 14, 191, 27, 10, 2, 288, 3, 322, 73, 1, 272, 85, 22, 5, 26, 13, 28, 19, 84, 70, 308, 92, 78, 15, 71, 72, 0, 82, 47, 36, 46, 41, 34];
const SKINS = [14, 78, 92, 84, 1088, 70, 308, 28, 19, 15, 71, 0, 10, 2, 73, 4, 13, 85, 82];
const HAIRS = [308, 0, 70, 28, 84, 484, 320, 19, 14, 226, 191, 25, 4, 72, 71, 15, 5, 26, 13, 85, 1, 272, 322, 10, 2];
type Paintable = "hatColor" | "skin" | "torso" | "arms" | "legs" | "hips" | "beardColor" | "wornColor" | "heldColor";
const TABS = [["hair", "Hair"], ["hats", "Hats"], ["face", "Face"], ["clothes", "Clothes"], ["extras", "Extras"], ["ink", "Tattoos"]] as const;
type TabId = (typeof TABS)[number][0];
const FLAT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const one = (ldraw: string, color: number): Ghost[] => [{ ldraw, color, m: [0, 0, 0, ...FLAT] } as Ghost];
const any = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)], keys = <T extends object>(o: T) => Object.keys(o) as (keyof T)[];

function Paint({ label, of, from = COLORS, also }: { label: string; of: Paintable; from?: number[]; also?: (c: number) => Partial<Look> }) {
  const now = useJeebes((s) => s.look[of]), looks = useStudio((s) => s.looks);
  return <div className="jpaint"><small>{label}</small><div>{from.map((c) => { const l = looks.get(c); return l && <button key={c} className={cx(c === now && "on")} title={l.name} aria-label={`${label}: ${l.name}`} style={{ background: `#${l.hex.replace("#", "")}` }} onClick={() => wear({ [of]: c, ...also?.(c) })} />; })}</div></div>;
}
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section><h4>{title}</h4>{children}</section>;
/** Real parts to choose from, with their pictures. */
function Shelf({ list, now, color, act }: { list: (string | number)[][]; now: string; color?: number; act: (id: string, color: number) => void }) {
  return <div className="jshelf">{list.map(([id, name, own]) => <button key={id} className={cx(id === now && "on")} onClick={() => act(id as string, own as number)}>{id ? <Picture id={`wear/${id}/${color ?? own}`} make={() => one(id as string, color ?? (own as number))} w={220} h={180} /> : <span className="picture none" />}<span>{name}</span></button>)}</div>;
}
function Several<T extends string>({ all, now, act }: { all: Record<T, string>; now: T[]; act: (v: T[]) => void }) {
  return <div className="jchips">{(Object.entries(all) as [T, string][]).map(([v, name]) => <button key={v} aria-pressed={now.includes(v)} className={cx(now.includes(v) && "on")} onClick={() => act(now.includes(v) ? now.filter((x) => x !== v) : [...now, v])}>{name}</button>)}</div>;
}
const chips = <T extends object>(o: T) => Object.entries(o) as [Extract<keyof T, string>, string][];

/** He stands on a turntable: drag to see him from all sides. */
function Mirror({ close }: { close: boolean }) {
  const el = useRef<HTMLCanvasElement>(null), look = useJeebes((s) => s.look), st = useRef<Stage | null>(null), near = useRef(close);
  near.current = close;
  useEffect(() => {
    const c = el.current!; let s: Stage; try { s = new Stage(c); } catch { return; }
    st.current = s; s.pose.turn = 0.35; let raf = 0, t = 0, last = 0, up = 0, blink = 2, w = 0, h = 0;
    void wardrobe().then(() => s.dress(useJeebes.getState().look));
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame); const dt = Math.min(0.1, (now - last) / 1000); if (dt < 1 / 45) return; last = now; t += dt;
      const goal = near.current ? 1 : 0; const was = up; up += (goal - up) * (1 - Math.exp(-9 * dt)); if (Math.abs(goal - up) < 0.002) up = goal;
      if (w !== c.parentElement!.clientWidth || h !== c.parentElement!.clientHeight || was !== up) { w = c.parentElement!.clientWidth; h = c.parentElement!.clientHeight; s.resize(w, h, h * (0.98 + up * 0.92)); s.pose.y = -38 * up; }
      if ((blink -= dt) < -0.12) blink = 1.6 + Math.random() * 3;
      s.pose.headTurn = Math.sin(t * 0.7) * 0.16; s.pose.armR = 0.12 + Math.sin(t * 1.3) * 0.06; s.pose.armL = 0.5 + Math.sin(t * 1.1) * 0.05;
      s.face = { ...CALM, mouth: t % 9 > 7 ? "grin" : "smile", eyes: blink < 0 ? "blink" : "open" }; s.draw(dt);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); s.close(); st.current = null; };
  }, []);
  useEffect(() => { void st.current?.equip(look, play); }, [look]);
  const turn = (e: React.PointerEvent<HTMLElement>) => { const c = e.currentTarget, x = e.clientX, from = st.current?.pose.turn ?? 0; c.setPointerCapture(e.pointerId); const move = (m: PointerEvent) => { if (st.current) st.current.pose.turn = from + (m.clientX - x) * 0.012; }, end = () => { c.removeEventListener("pointermove", move); c.removeEventListener("pointerup", end); }; c.addEventListener("pointermove", move); c.addEventListener("pointerup", end); };
  return <div className="jmirror" onPointerDown={turn}><canvas ref={el} aria-label="Jeebes, drag to turn him" /></div>;
}

function surprise(): Partial<Look> {
  const hair = any(HAIRS.slice(0, 16)), skin = any(SKINS.slice(0, 7)), shirt = any(keys(SHIRTS)), bare = shirt === "bare" || shirt === "tank", torso = shirt === "bare" ? skin : any(COLORS.slice(0, 31)), pants = any(COLORS.slice(0, 31)), maybe = (p: number) => Math.random() < p, chin = maybe(0.12) ? any(all.beards)[0] : "";
  return { hat: maybe(0.7) ? any(all.hair)[0] : any(all.hats)[0], hatColor: hair, skin, torso, arms: bare ? skin : torso, legs: pants, hips: maybe(0.6) ? pants : 0, shirt, beard: any(keys(BEARDS)), chin, beardColor: hair, glasses: maybe(0.45) ? any(keys(GLASSES)) : "none", marks: keys(MARKS).filter(() => maybe(0.1)), pierce: keys(PIERCINGS).filter(() => maybe(0.12)),
    inkFace: maybe(0.1) ? any(keys(INKS)) : "none", inkRight: bare || maybe(0.2) ? any(keys(INKS)) : "none", inkLeft: bare ? any(keys(INKS)) : "none", inkChest: bare ? any(keys(INKS)) : "none", ...(() => { const [w, , wc] = maybe(0.35) ? any(all.worn) : all.worn[0], [h, , hc] = maybe(0.35) ? any(all.held) : all.held[0]; return { worn: w as string, wornColor: wc as number, held: h as string, heldColor: hc as number }; })() };
}

/** Give him a photo and he dresses up as whoever is on it. A model on the gaming box chooses, so the travel app has no such button. */
function LikeMe() {
  const [busy, setBusy] = useState(false);
  const look = async (f: File) => {
    setBusy(true); play("tap");
    try { const like = await api.jeebesLike(await shrink(f)); play("tumble"); wear(like as Partial<Look>); }
    catch (e) { toast(e instanceof DOMException ? "That picture could not be read." : (e as Error).message, true); }
    finally { setBusy(false); }
  };
  return <label className={cx("btn go likeme", busy && "busy")} aria-busy={busy}><Camera size={16} />{busy ? "Looking closely…" : "Look like a photo"}<input type="file" accept="image/*" className="unseen" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void look(f); }} /></label>;
}

export function JeebesStudio() {
  const s = useJeebes(), l = s.look, [tab, setTab] = useState<TabId>("hair"), bare = l.shirt === "bare";
  return (
    <div className="jstudio">
      <Mirror close={tab !== "clothes" && tab !== "extras" && tab !== "ink"} />
      <div className="row">{!TRAVEL && <LikeMe />}<button className="btn" onClick={() => { play("tumble"); wear(surprise()); }}><Dices size={16} />Surprise me</button><button className="btn" onClick={() => wear(FIRST)}><RotateCcw size={15} />Start over</button></div>
      <div className="seg">{([["whole", "All of him"], ["head", "Just his head"], ["face", "Just his face"]] as const).map(([v, name]) => <button key={v} className={cx(s.shown === v && "on")} onClick={() => useJeebes.setState({ shown: v })}>{name}</button>)}</div>
      <nav className="jtabs">{TABS.map(([id, name]) => <button key={id} className={cx(tab === id && "on")} onClick={() => { play("tap"); setTab(id); }}>{name}</button>)}</nav>
      {tab === "hair" && <><Paint label="Hair colour" of="hatColor" from={HAIRS} also={(c) => ({ beardColor: c })} /><Shelf list={all.hair} now={l.hat} color={l.hatColor} act={(hat) => wear({ hat })} /></>}
      {tab === "hats" && <><Paint label="Colour" of="hatColor" /><Shelf list={all.hats} now={l.hat} color={l.hatColor} act={(hat) => wear({ hat })} /></>}
      {tab === "face" && <><Paint label="Skin" of="skin" from={SKINS} also={(c) => ({ ...(l.arms === l.skin ? { arms: c } : {}), ...(bare ? { torso: c } : {}) })} />
        <Part title="Glasses"><Chips all={chips(GLASSES)} now={l.glasses} act={(glasses) => wear({ glasses: glasses as Glasses })} /></Part>
        <Part title="Facial hair"><Chips all={chips(BEARDS)} now={(l.chin ? "" : l.beard) as Beard} act={(beard) => wear({ beard, chin: "" })} /><Shelf list={all.beards} now={l.chin} color={l.beardColor} act={(chin) => wear({ chin: chin === l.chin ? "" : chin })} /><Paint label="Its colour" of="beardColor" from={HAIRS} /></Part>
        <Part title="Piercings"><Several all={PIERCINGS} now={l.pierce} act={(pierce) => wear({ pierce })} /></Part>
        <Part title="Make-up and marks"><Several all={MARKS} now={l.marks} act={(marks) => wear({ marks })} /></Part></>}
      {tab === "clothes" && <><Part title="Shirt"><Chips all={chips(SHIRTS)} now={l.shirt} act={(shirt: Shirt) => wear({ shirt, ...(shirt === "bare" ? { torso: l.skin, arms: l.skin } : shirt === "tank" ? { arms: l.skin, ...(bare ? { torso: 15 } : {}) } : bare ? { torso: 1, arms: 1 } : {}) })} /></Part>
        {!bare && <Paint label="Shirt" of="torso" also={(c) => (l.arms === l.torso ? { arms: c } : {})} />}
        <Part title="Sleeves"><Chips all={[["long", "Sleeves"], ["bare", "Bare arms"]] as const} now={l.arms === l.skin ? "bare" : "long"} act={(v) => wear({ arms: v === "bare" ? l.skin : l.torso === l.skin ? 1 : l.torso })} />{l.arms !== l.skin && <Paint label="Sleeves" of="arms" />}</Part>
        <Paint label="Trousers" of="legs" also={(c) => (l.hips === l.legs ? { hips: c } : {})} /><Paint label="Belt" of="hips" /></>}
      {tab === "extras" && <><Part title="Around his neck and on his back"><Shelf list={all.worn} now={l.worn} act={(worn, c) => wear({ worn, wornColor: c })} />{l.worn && <Paint label="Its colour" of="wornColor" />}</Part>
        <Part title="In his hand"><Shelf list={all.held} now={l.held} act={(held, c) => wear({ held, heldColor: c })} />{l.held && <Paint label="Its colour" of="heldColor" />}</Part></>}
      {tab === "ink" && <>{([["inkRight", "Right arm"], ["inkLeft", "Left arm"], ["inkChest", "Chest"], ["inkFace", "Face"]] as const).map(([k, name]) => <Part key={k} title={name}><Chips all={chips(INKS)} now={l[k]} act={(v) => wear({ [k]: v, ...(v === "none" ? {} : k === "inkChest" && !bare && l.shirt !== "tank" ? { shirt: "bare", torso: l.skin, arms: l.skin } : k === "inkRight" || k === "inkLeft" ? { arms: l.skin } : {}) })} /></Part>)}</>}
    </div>
  );
}
