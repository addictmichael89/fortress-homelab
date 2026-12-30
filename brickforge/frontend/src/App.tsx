import { Blocks, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { api } from "./lib/api";
import { onFinished, pauseAssembly, brick, cancelCarry, canUnground, clearShot, dropNext, get, grab, loadProjects, lastStep, loadChat, openProject, patch, pick, putDown, remove, rotate, set, shoot, toast, travel, unground, useStudio, view } from "./lib/store";
import { cancelMove, cancelPlace, closeCity, pickThing, remove as removeCityThing, setPanelOpen, startMove, toggleRoadMode, turnPlacing, turnThing, undo as undoCity, useCity } from "./lib/city";
import { handClear, handGo, handLook, handTurn, handUndo, leaveHand, takeBrick, useHand } from "./lib/hand";
import { wirePad } from "./lib/pad";
import { leave as leavePlay, usePlay } from "./jeebes/play";
import { play, wireSound } from "./lib/sound";
import { Viewport } from "./viewport/Viewport";
import { BookPanel } from "./ui/Books";
import { Center } from "./ui/Center";
import { GameMenu } from "./ui/GameMenu";
import { brushOn, dropPicture } from "./ui/Ground";
import { LeftDock } from "./ui/LeftDock";
import { NewBuild } from "./ui/NewBuild";
import { RightDock } from "./ui/RightDock";
import { TopBar } from "./ui/TopBar";
import { PadLayer } from "./ui/Pad";
import { PickModel } from "./ui/PickModel";
import { TRAVEL } from "./lib/where";
import { HomeFilm } from "./ui/HomeFilm";
import { cx } from "./ui/bits";

function keys(e: KeyboardEvent) {
  if (usePlay.getState().on) return;
  const t = e.target as HTMLElement;
  if (t.closest("input:not([type=range]):not([type=checkbox]), textarea, select, dialog, .gamemenu")) return;
  const s = get(), k = e.key.toLowerCase();
  const c = useCity.getState();
  if (c.on) {
    if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); undoCity(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (k === "escape") {
      e.preventDefault();
      if (c.moving) cancelMove();
      else if (c.placing) cancelPlace();
      else if (c.roadMode) toggleRoadMode();
      else if (c.panelOpen) setPanelOpen(false);
      else if (c.picked) pickThing(null);
      else void closeCity();
      return;
    }
    if (k === "r") { e.preventDefault(); if (c.placing) turnPlacing(); else if (c.picked) turnThing(c.picked); return; }
    if ((k === "delete" || k === "backspace" || k === "x") && c.picked) { e.preventDefault(); removeCityThing(c.picked); return; }
    if ((k === "g" || k === "m") && c.picked) { e.preventDefault(); startMove(c.picked); return; }
    if (k === "f") { e.preventDefault(); view.it?.frameCity(); return; }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); if (s.onGround && canUnground()) { if (!e.shiftKey) unground(); } else void travel(e.shiftKey ? (s.scene?.redo ?? null) : (s.scene?.parent ?? null)); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const h = useHand.getState();
  if (h.on) {
    const mine: Record<string, () => void> = { " ": handGo, enter: handGo, escape: () => (h.held ? takeBrick(null) : leaveHand()), backspace: handUndo, x: handClear, f: handLook, e: () => set({ explode: s.explode > 0 ? 0 : 0.6 }), "[": () => handTurn(-1), "]": () => handTurn(1), arrowleft: () => handTurn(-1), arrowright: () => handTurn(1) };
    if (mine[k] && !(t.closest("button") && (k === " " || k === "enter"))) { e.preventDefault(); mine[k](); }
    return;
  }
  const step = (d: number) => { const last = lastStep(s.scene), n = (s.step ?? last) + d; set({ step: n >= last ? null : Math.max(1, n), playing: false }); };
  const act: Record<string, () => void> = {
    g: () => void (s.carrying ? cancelCarry() : grab()), r: rotate, x: remove, delete: remove, w: () => set({ gizmo: !s.gizmo && s.picked.size > 0 }), f: () => view.it?.frameSelected(),
    s: () => s.picked.size === 1 && set({ right: true, side: "details", swapping: s.swapping + 1 }), a: () => set({ picked: new Set(s.scene?.bricks.filter((b) => !s.hidden.has(b.submodel)).map((b) => b.id)) }),
    e: () => set({ explode: s.explode > 0 ? 0 : 1 }), "[": () => step(-1), "]": () => step(1), "1": () => set({ mode: "pbr" }), "2": () => set({ mode: "core" }), "3": () => set({ mode: "stress" }), "4": () => set({ mode: "cycles" }),
    " ": () => s.assembly ? pauseAssembly() : s.waiting.length ? dropNext() : s.moving ? set({ rolling: !s.rolling }) : set({ playing: !s.playing, step: s.playing ? s.step : (s.step ?? 1) }), escape: () => (s.carrying ? cancelCarry() : s.proposal ? undefined : set({ picked: new Set(), gizmo: false })),
  };
  if (TRAVEL && "34".includes(k)) return;
  if (act[k]) { e.preventDefault(); act[k](); }
}

export function App() {
  const el = useRef<HTMLDivElement>(null), dialog = useStudio((s) => s.dialog), toasts = useStudio((s) => s.toasts), carrying = useStudio((s) => s.carrying);
  const opening = useStudio((s) => s.opening);
  const left = useStudio((s) => s.left), right = useStudio((s) => s.right), menu = useStudio((s) => s.menu);
  const cityOn = useCity((s) => s.on);
  useEffect(() => { if (!opening) view.it?.begin(); }, [opening]);      // however the intro is left (tap, key, controller, back button), the bricks may come
  useEffect(wireSound, []);
  useEffect(wirePad, []);
  useEffect(() => onFinished(() => play("win")), []);
  // The phone's back button closes what is open, one thing at a time. The app asks this first and leaves when nothing was.
  useEffect(() => {
    (window as unknown as { back: () => boolean }).back = () => {
      const s = get(), c = useCity.getState();
      if (s.opening) set({ opening: false });
      else if (usePlay.getState().on) leavePlay();
      else if (s.menu) set({ menu: false });
      else if (c.on) {
        if (c.moving) cancelMove();
        else if (c.placing) cancelPlace();
        else if (c.roadMode) toggleRoadMode();
        else if (c.panelOpen) setPanelOpen(false);
        else if (c.picked) pickThing(null);
        else void closeCity();
      }
      else if (s.carrying) cancelCarry(); else if (useHand.getState().held && !s.menu) takeBrick(null); else if (useHand.getState().on && !s.menu && !s.dialog) leaveHand(); else if (s.dialog && s.scene) set({ dialog: null }); else if (innerWidth <= 900 && (s.left || s.right)) set({ left: false, right: false });
      else if (s.explode) set({ explode: 0 }); else if (s.steering || s.step !== null) set({ steering: false, playing: false, step: null }); else if (s.picked.size) set({ picked: new Set(), gizmo: false }); else return false;
      return true;
    };
  }, []);
  // The keyboard of a phone leaves less room than the page knows of.
  useEffect(() => {
    const v = visualViewport;
    if (!v) return;
    const f = () => { document.documentElement.style.setProperty("--tall", `${Math.round(v.height)}px`); if (v.offsetTop) scrollTo(0, 0); };
    f(); v.addEventListener("resize", f);
    return () => v.removeEventListener("resize", f);
  }, []);

  // A window made narrow has no room for both.
  useEffect(() => { const m = matchMedia("(max-width: 900px)"), f = () => { if (m.matches) set({ left: false, right: false }); }; m.addEventListener("change", f); return () => m.removeEventListener("change", f); }, []);

  useEffect(() => {
    let v: Viewport;
    try {
      v = new Viewport(el.current!, {
        pick, hover: (hover) => set({ hover }), camera: clearShot, progress: (done, all) => set({ loading: done < all ? { done, all } : null }),
        moved: (m) => void patch(m.map((x) => ({ op: "move", ...x })), "Moved"),
        time: (time) => set({ time }), dab: brushOn,
        lifted: () => play("tap"), clicked: () => play("snap"),
        rested: () => { const s = get(); if (s.mode === "cycles" && !s.shot && !s.shooting && !s.carrying) void shoot(); },
      });
    } catch { toast("This browser cannot draw in 3D. Turn on hardware acceleration.", true); return; }
    view.it = v; v.tempo = get().tempo;
    const s0 = get();
    if (!s0.opening) v.begin();                 // no intro, nothing to wait for
    v.setWear(s0.wear); v.setLogo(s0.logo); v.setAzimuth(s0.azimuth); v.setLit(s0.lit); v.fstop = s0.fstop;
    const off = useStudio.subscribe((s, o) => {
      if (s.stage !== o.stage) void v.setStage(s.stage);
      if (s.wear !== o.wear) v.setWear(s.wear);
      if (s.logo !== o.logo) v.setLogo(s.logo);
      if (s.azimuth !== o.azimuth) v.setAzimuth(s.azimuth);
      if (s.lit !== o.lit) v.setLit(s.lit);
      if (s.fstop !== o.fstop) { v.fstop = s.fstop; v.touch(); }
      if (s.brush !== o.brush) v.painting = !!s.brush;
      if (s.picked !== o.picked) v.setSelected(s.picked);
      if (s.gizmo !== o.gizmo || (s.gizmo && s.picked !== o.picked)) v.setGizmo(s.gizmo && s.picked.size > 0);
      if (s.moving !== o.moving || s.rolling !== o.rolling || (s.time !== o.time && !s.rolling)) v.setMotion(s.moving, s.time, s.rolling);
      const seen = s.mode !== o.mode || s.hidden !== o.hidden || s.step !== o.step || s.explode !== o.explode || s.spread !== o.spread || s.waiting !== o.waiting;
      if (seen) v.setFilter({ mode: s.mode, hidden: s.hidden, step: s.step, explode: s.explode, spread: s.spread, wait: new Set(s.waiting) });
      if (seen || s.stage !== o.stage || s.wear !== o.wear || s.azimuth !== o.azimuth || s.fstop !== o.fstop || s.scene?.rev !== o.scene?.rev) clearShot();
    });
    void (async () => {
      try {
        const c = await api.colors();
        set({ looks: new Map(c.rebrickable.map((l) => [l.id, l])) });
        await v.start(c.rebrickable, c.ldraw, s0.stage);
        await loadProjects();
        const want = new URLSearchParams(location.search).get("project"), all = get().projects;
        const open = all.find((p) => p.project_id === want) ?? all[0];
        if (open) await openProject(open.project_id); else { set({ dialog: "new" }); }
        set({ settled: true });                             // from here on an empty view means there is no build
        await loadChat();
      } catch (e) { toast((e as Error).message, true); } finally { set({ settled: true }); }
    })();
    // Working on the build takes the keyboard back from a search box.
    const blur = (e: PointerEvent) => { if ((e.target as HTMLElement).closest?.(".canvas, .lot")) (document.activeElement as HTMLElement | null)?.blur(); };
    addEventListener("pointerdown", blur, true);
    addEventListener("keydown", keys);
    const paste = (e: ClipboardEvent) => { const f = [...(e.clipboardData?.files ?? [])].find((x) => x.type.startsWith("image/")); if (f) { e.preventDefault(); void dropPicture(f); } };
    addEventListener("paste", paste);
    return () => { off(); removeEventListener("paste", paste); removeEventListener("pointerdown", blur, true); removeEventListener("keydown", keys); v.dispose(); view.it = null; };
  }, []);

  // A carried brick follows the pointer everywhere, and lands where the button is let go over the build.
  useEffect(() => {
    if (!carrying) return;
    if (innerWidth <= 900) set({ left: false, right: false });       // the panel would cover the build
    const from = performance.now(), fromVault = !!(carrying.lot || carrying.items);
    const over = (e: PointerEvent) => (e.target as HTMLElement).closest?.(".canvas") || document.elementFromPoint(e.clientX, e.clientY)?.closest(".canvas");
    const move = (e: PointerEvent) => void view.it?.carryTo(e);
    const drop = async (e: PointerEvent) => { await view.it?.carryTo(e); await putDown(); };        // a tap has no move before it
    const up = (e: PointerEvent) => { if ((e.target as HTMLElement).closest?.(".carry")) return; if (fromVault) { if (over(e)) void drop(e); else if (performance.now() - from > 250) cancelCarry(); } else if (e.button === 0 && over(e)) void drop(e); };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    return () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); };
  }, [carrying]);

  return (
    <div className="app">
      <TopBar />
      <main>
        {!cityOn && <LeftDock open={left} />}
        <section className="center" onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); void dropPicture(e.dataTransfer.files[0]); } }}>
          <div ref={el} className="view" />
          <Center />
          {!cityOn && <BookPanel />}
          {!cityOn && (left || right) && <div className="shade" onClick={() => set({ left: false, right: false })} />}
          {!cityOn && <button className={cx("edge l", left && "out")} title={left ? "Close panel" : "Bricks and tools"} aria-label={left ? "Close left panel" : "Open left panel"} aria-expanded={left} onClick={() => set({ left: !left, ...(innerWidth <= 900 ? { right: false } : {}) })}>{left ? <X size={18} /> : <Blocks size={19} />}</button>}
          {!cityOn && right && <button className="edge r out" title="Close panel" aria-label="Close right panel" onClick={() => set({ right: false })}><X size={18} /></button>}
          <div className="toasts" role="status">{toasts.map((t) => <div key={t.id} className={cx("toast", t.bad && "bad")}>{t.text.replace(/\b(m\d+|b[0-9a-f]{6,})\b/g, (id) => brick(id)?.name ?? id)}{t.again && <button className="btn" onClick={() => { set((s) => ({ toasts: s.toasts.filter((x) => x.id !== t.id) })); t.again!(); }}>Keep it anyway</button>}</div>)}</div>
        </section>
        {!cityOn && <RightDock />}
      </main>
      {(dialog === "new" || dialog === "kits") && !opening && (TRAVEL ? <PickModel add={dialog === "kits"} /> : <NewBuild add={dialog === "kits"} />)}
      {dialog === "home" && <HomeFilm />}
      {menu && <GameMenu />}
      <PadLayer />
    </div>
  );
}
