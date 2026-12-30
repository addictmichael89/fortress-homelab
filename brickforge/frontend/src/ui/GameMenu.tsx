import { Bot, Settings as Cog, Smile, Blocks, Box, Download, FileCode2, Hammer, Home, ListChecks, Lock, MapPin, Music2, PackageOpen, Plane, Play, Plus, ShoppingCart, SkipBack, SkipForward, Trash2, Unlock, Volume2, X, Shirt } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { createAndOpenCity, deleteCity, loadCities, openCity, useCity } from "../lib/city";
import { setTempo, get, loadProjects, openProject, set, setStatus, toast, useStudio, view } from "../lib/store";
import { play, radioOn, setMusic, skip, tune, useSound } from "../lib/sound";
import type { StageName } from "../lib/types";
import { Chips, SizeAndPlace, useJeebes } from "../jeebes/Jeebes";
import { JeebesStudio } from "../jeebes/Studio";
import { BuildPicture } from "./Picture";
import { travelModels } from "../lib/travel";
import { TRAVEL, VERSION } from "../lib/where";
import { cx, Slider, Studs } from "./bits";
import { PadSettings } from "./Pad";

type Page = "wardrobe" | "settings" | "home" | "builds" | "lists" | "music" | "look" | "cities";
const STAGES: [StageName, string][] = [["dark_tech", "Dark slate"], ["oak_desk", "Oak desk"], ["xray", "Blueprint"]];

function Cities({ close }: { close: () => void }) {
  const cities = useCity((s) => s.cities);
  const nowId = useCity((s) => s.city?.id);
  const [name, setName] = useState("");
  const [sure, setSure] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { void loadCities().catch(() => {}); }, []);
  const startNew = async () => {
    setBusy(true);
    try {
      await createAndOpenCity(name.trim() || "My city");
      close();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const open = async (id: string) => {
    setBusy(true);
    try {
      await openCity(id);
      close();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setBusy(false);
    }
  };
  const drop = async (id: string) => {
    try {
      await deleteCity(id);
      setSure("");
    } catch (e) {
      toast((e as Error).message, true);
    }
  };
  return (
    <div className="cities-panel">
      <div className="city-new-row">
        <input
          value={name}
          maxLength={80}
          placeholder="City name"
          aria-label="City name"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void startNew(); }}
        />
        <button className="bigbtn y" aria-label="New city" disabled={busy} onClick={() => void startNew()}>
          <Plus size={20} strokeWidth={3} />
          <span>New city</span>
        </button>
      </div>
      {cities.length > 1 ? (
        <div className="cards">
          {cities.map((c, k) => (
            <div key={c.id} className={cx("card", `c${(k % 3) + 1}`, c.id === nowId && "on")}>
              <button onClick={() => void open(c.id)}>
                <span className="picture"><MapPin size={28} /></span>
                <b>{c.name}</b>
                <small>{c.things} {c.things === 1 ? "thing" : "things"}</small>
              </button>
              <button
                className={cx("tiny", sure === c.id && "danger")}
                title={sure === c.id ? "Press again to delete it" : "Delete"}
                aria-label={`Delete ${c.name}`}
                onClick={() => (sure === c.id ? void drop(c.id) : setSure(c.id))}
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      ) : cities.length === 1 ? (
        <div className="rows">
          <button className="bigbtn g" disabled={busy} onClick={() => void open(cities[0].id)}>
            <MapPin size={20} />
            <span>Open {cities[0].name}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function Builds({ close }: { close: () => void }) {
  const projects = useStudio((s) => s.projects), now = useStudio((s) => s.scene?.project.project_id), [sure, setSure] = useState("");
  useEffect(() => { void loadProjects().catch(() => {}); }, []);
  const drop = async (id: string) => {
    try {
      await api.remove(id);
      await loadProjects();
      if (id === now) { const next = get().projects[0]; if (next) await openProject(next.project_id); else { set({ scene: null }); await view.it?.show([], true); } }
    } catch (e) { toast((e as Error).message, true); }
  };
  return (
    <div className="cards">
      <button className="card new" onClick={() => { close(); set({ dialog: "new" }); }}><Plus size={34} strokeWidth={3} /><b>New build</b></button>
      {projects.map((p, k) => (
        <div key={p.project_id} className={cx("card", `c${k % 5}`, p.project_id === now && "on")}>
          <button onClick={() => { close(); void openProject(p.project_id); }}>{p.pieces ? <BuildPicture id={p.project_id} rev={p.head_rev} box={p.box} /> : <span className="picture"><Blocks size={30} /></span>}<b>{p.name}</b><small><i className={cx("led", p.physics_ok === 1 ? "good" : p.physics_ok === 0 ? "bad" : "")} />{p.pieces} bricks</small></button>
          <button className={cx("tiny", sure === p.project_id && "danger")} title={sure === p.project_id ? "Press again to delete it" : "Delete"} aria-label={`Delete ${p.name}`} onClick={() => (sure === p.project_id ? void drop(p.project_id) : setSure(p.project_id))}><Trash2 size={14} /></button>
        </div>
      ))}
    </div>
  );
}

function Lists() {
  const p = useStudio((s) => s.scene?.project);
  const app = !TRAVEL && <a className="bigrow g" href="/BrickForge.apk" download><Plane size={20} /><span><b>BrickForge for trips</b><small>Android app, needs no internet</small></span></a>;
  if (!p) return <div className="rows"><p className="empty">Open a build first.</p>{app}</div>;
  const at = (k: string) => `/api/projects/${p.project_id}/export/${k}`, locked = p.status !== "draft";
  return (
    <div className="rows">
      <a className="bigrow y" href={at("shopping")} target="_blank" rel="noreferrer"><ShoppingCart size={20} /><span><b>Shopping list</b><small>What this build needs that you don't have</small></span></a>
      <a className="bigrow" href={at("buy")} download><Download size={20} /><span><b>Shopping list for BrickLink</b><small>Upload it there as a wanted list</small></span></a>
      <a className="bigrow" href={at("picklist")} target="_blank" rel="noreferrer"><ListChecks size={20} /><span><b>Pick list</b><small>Every brick, bag by bag, to tick off</small></span></a>
      <a className="bigrow" href={at("xml")} download><Download size={20} /><span><b>All bricks for BrickLink</b></span></a>
      <a className="bigrow" href={at("mpd")} download><FileCode2 size={20} /><span><b>3D model file</b><small>LDraw, opens in other LEGO programs</small></span></a>
      <button className="bigrow" onClick={() => void setStatus(locked ? "draft" : "built_digital")}>{locked ? <Unlock size={20} /> : <Lock size={20} />}<span><b>{locked ? "Unlock this build" : "Lock this build"}</b><small>{locked ? "Its bricks go back on the shelf" : "Keeps its bricks reserved and safe from changes"}</small></span></button>
      {locked && <button className="bigrow" onClick={() => void setStatus(p.status === "built_physical" ? "draft" : "built_physical")}>{p.status === "built_physical" ? <PackageOpen size={20} /> : <Hammer size={20} />}<span><b>{p.status === "built_physical" ? "I took it apart" : "I built it for real"}</b></span></button>}
      {app}
    </div>
  );
}

export function MusicPanel() {
  const s = useSound(), now = s.tunes.find((t) => t.file === s.now);
  return (
    <div className="radio">
      <div className="deck">
        <span className={cx("disc", s.playing && "spinning")}><Music2 size={22} /></span>
        <span className="title"><b>{now?.title ?? "No tunes"}</b><small>{s.playing ? "Playing" : "Paused"}</small></span>
        <button className="round" aria-label="Previous tune" onClick={() => skip(-1)}><SkipBack size={16} fill="currentColor" /></button>
        <button className="round big" aria-label={s.playing ? "Pause the music" : "Play the music"} onClick={() => radioOn(!s.playing)}>{s.playing ? <span className="pausebars" /> : <Play size={20} fill="currentColor" />}</button>
        <button className="round" aria-label="Next tune" onClick={() => skip(1)}><SkipForward size={16} fill="currentColor" /></button>
      </div>
      <Slider label="Music" value={s.music} onChange={setMusic} />
      <Slider label="Sounds" value={s.fx} onChange={(fx) => { useSound.setState({ fx }); play("snap"); }} />
      <div className="tunes">{s.tunes.map((t) => <button key={t.file} className={cx(t.file === s.now && "on")} onClick={() => tune(t.file)}>{t.file === s.now && s.playing ? <span className="bricks"><i /><i /><i /></span> : <Play size={13} />}<span>{t.title}</span></button>)}</div>
      <small className="credits">Music: {now?.by ?? "none"}</small>
    </div>
  );
}

export function LookPanel() {
  const s = useStudio();
  return (
    <div className="stagepop">
      <div className="seg">{STAGES.map(([id, name]) => <button key={id} className={cx(s.stage === id && "on")} onClick={() => set({ stage: id })}><i className={`swatch ${id}`} />{name}</button>)}</div>
      <Slider label="Bucket wear" value={s.wear} onChange={(wear) => set({ wear })} />
      <Slider label="Light" value={s.azimuth} min={0} max={360} step={1} show={`${s.azimuth}°`} onChange={(azimuth) => set({ azimuth })} />
      <label className="switch"><input type="checkbox" checked={s.lit} onChange={(e) => set({ lit: e.target.checked })} /><i />Light the whole map</label>
      <Slider label="Lens" value={22 - s.fstop} min={0} max={19} step={1} show={`f/${s.fstop}`} onChange={(v) => set({ fstop: 22 - v })} />
      <label className="switch"><input type="checkbox" checked={s.logo} onChange={(e) => set({ logo: e.target.checked })} /><i />Stud letters</label>
      <div className="row">{(["front", "side", "top", "hero"] as const).map((w) => <button key={w} className="btn" onClick={() => view.it?.look(w)}>{w === "hero" ? "3/4" : w}</button>)}</div>
    </div>
  );
}

/** The people who drew the models of the travel app. */
function Makers() {
  const [who, setWho] = useState<string[]>([]);
  useEffect(() => { void travelModels().then((m) => setWho([...new Set(m.map((x) => x.by).filter(Boolean))].sort())); }, []);
  return <details className="credits"><summary>Who drew the models</summary>{who.join(", ")}. From the LDraw Official Model Repository, CC BY.</details>;
}

const Switch = ({ label, on, act }: { label: string; on: boolean; act: (v: boolean) => void }) => <label className="switch"><input type="checkbox" checked={on} onChange={(e) => act(e.target.checked)} /><i />{label}</label>;
type UpdateState = "idle" | "checking" | "none" | "ready" | "loading" | "installing" | "failed";
interface AppUpdateEvent { state: Exclude<UpdateState, "idle">; version?: string; progress?: number; message?: string; }
type PhoneBridge = { checkUpdate?: () => void; installUpdate?: () => void };

function AppUpdate() {
  const phone = (window as unknown as { Phone?: PhoneBridge }).Phone;
  const [upd, setUpd] = useState<{ state: UpdateState; version?: string; progress?: number; message?: string }>({ state: "idle" });
  useEffect(() => {
    if (!TRAVEL || typeof phone?.checkUpdate !== "function") return;
    const w = window as unknown as { brickforgeUpdate?: (ev: AppUpdateEvent) => void };
    w.brickforgeUpdate = (ev) => setUpd(ev);
    return () => { delete w.brickforgeUpdate; };
  }, [phone]);
  if (!TRAVEL || typeof phone?.checkUpdate !== "function") return null;
  const busy = upd.state === "checking" || upd.state === "loading" || upd.state === "installing";
  const label = upd.state === "checking" ? "Checking…" : upd.state === "ready" ? (upd.version ? `Update to ${upd.version}` : "Update BrickForge") : upd.state === "loading" ? `Downloading… ${upd.progress ?? 0}%` : upd.state === "installing" ? "Installing…" : "Check for updates";
  const color = upd.state === "ready" ? "g" : upd.state === "checking" ? "y" : "o";
  const act = () => (upd.state === "ready" ? phone.installUpdate?.() : phone.checkUpdate?.());
  return (
    <section className="app-update">
      <h3><Download size={18} />BrickForge {VERSION}</h3>
      <button className={cx("bigbtn", color)} disabled={busy} onClick={act}><Download size={20} />{label}</button>
      {upd.state === "loading" && <span className="bar" aria-label="Download progress"><i style={{ width: `${Math.max(0, Math.min(100, upd.progress ?? 0))}%` }} /></span>}
      {upd.state === "none" && <small>You have the latest version.</small>}
      {upd.state === "failed" && <small className="gap">{upd.message || "The studio at home does not answer. Are you on your home Wi-Fi?"}</small>}
    </section>
  );
}

/** Everything that can be set, on one page. */
export function Settings({ studio }: { studio: () => void }) {
  const j = useJeebes(), s = useStudio(), snd = useSound(), to = useJeebes.setState;
  return (
    <div className="settings">
      <section><h3><Smile size={18} />Jeebes</h3>
        <Switch label="Jeebes is here" on={j.on} act={(on) => to({ on })} />
        <button className="bigbtn o" onClick={studio}><Shirt size={20} />His looks</button>
        {j.on && <><SizeAndPlace /><Switch label="Moves" on={j.moves} act={(moves) => to({ moves })} /><Switch label="Voice" on={j.voice} act={(voice) => to({ voice })} /><Switch label="Talks on his own" on={j.chatty} act={(chatty) => to({ chatty })} /><Switch label="Speech bubbles" on={j.bubbles} act={(bubbles) => to({ bubbles })} /></>}
        <h4>When he is not building</h4><Chips all={[["drone", "A drone builds"], ["none", "The bricks fly in"]] as const} now={j.helper} act={(helper) => to({ helper })} /></section>
      <section><h3><Hammer size={18} />Building</h3>
        <Switch label="Build a new kit before my eyes" on={s.unpack} act={(unpack) => set({ unpack })} />
        <Slider label="Building speed" value={s.tempo} min={0.5} max={4} step={0.1} show={`${s.tempo.toFixed(1)}x`} onChange={setTempo} /></section>
      {!TRAVEL && <section><h3><Bot size={18} />AI builder</h3>
        <div className="seg">{([["set", "This set"], ["all", "My bricks"], ["any", "Any brick"]] as const).map(([v, name]) => <button key={v} className={cx(s.reach === v && "on")} onClick={() => set({ reach: v })}>{name}</button>)}</div>
        <Switch label="Ask me before it changes a build" on={s.askFirst} act={(askFirst) => set({ askFirst })} /></section>}
      <PadSettings />
      <section><h3><Volume2 size={18} />Sound</h3>
        <Slider label="Music" value={snd.music} onChange={setMusic} /><Slider label="Sounds" value={snd.fx} onChange={(fx) => { useSound.setState({ fx }); play("snap"); }} /></section>
      <section><h3><Box size={18} />Table and light</h3><LookPanel /></section>
      <AppUpdate />
    </div>
  );
}

const TITLE: Record<Page, string> = { wardrobe: "Jeebes' studio", settings: "Settings", home: "BrickForge", builds: "My builds", lists: "Lists and files", music: "Music", look: "Table and light", cities: "City" };
/** The game menu: everything that is not building. */
export function GameMenu() {
  const [page, setPage] = useState<Page>(() => useStudio.getState().menuPage ?? "home"), close = () => set({ menu: false, menuPage: null });
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); if (page === "home") close(); else setPage(page === "wardrobe" ? "settings" : "home"); } }; addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true); }, [page]);
  const go: [string, string, typeof Home, () => void][] = [
    ["Keep building", "r", Play, close], ["New build", "y", Plus, () => { close(); set({ dialog: "new" }); }], ["My builds", "b", Blocks, () => setPage("builds")],
    ["City", "g", MapPin, () => setPage("cities")], ["Lists and files", "g", ShoppingCart, () => setPage("lists")],
    ["Music and sounds", "o", Volume2, () => setPage("music")], ["Table and light", "p", Box, () => setPage("look")], ["Settings", "w", Cog, () => setPage("settings")]].filter(([name]) => !TRAVEL || name !== "Lists and files") as [string, string, typeof Home, () => void][];
  return (
    <div className="gamemenu" role="dialog" aria-modal="true" aria-label="Menu" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className={cx("plate", page)}>
        <Studs n={12} />
        <header>{page !== "home" && <button className="round" aria-label="Back" onClick={() => setPage(page === "wardrobe" ? "settings" : "home")}><Home size={17} /></button>}<h2>{TITLE[page]}</h2><button className="round" aria-label="Close menu" onClick={close}><X size={18} /></button></header>
        <div className="inside">
          {page === "home" && <><nav className="bigs">{go.map(([name, color, I, act]) => <button key={name} aria-label={name === "City" ? "City" : undefined} className={cx("bigbtn", color)} onClick={act}><I size={21} />{name}</button>)}</nav>
            <small className="credits">Sets and parts: <a href="https://rebrickable.com" target="_blank" rel="noreferrer">Rebrickable</a>. Part shapes: LDraw.org, CC BY 4.0. LEGO is a trademark of the LEGO Group. BrickForge {VERSION}</small>{TRAVEL && <Makers />}</>}
          {page === "builds" && <Builds close={close} />}{page === "cities" && <Cities close={close} />}{page === "lists" && <Lists />}{page === "music" && <MusicPanel />}{page === "look" && <LookPanel />}{page === "settings" && <Settings studio={() => setPage("wardrobe")} />}{page === "wardrobe" && <JeebesStudio />}
        </div>
      </div>
    </div>
  );
}
