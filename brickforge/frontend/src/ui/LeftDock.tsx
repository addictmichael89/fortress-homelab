import { Blocks, BookOpen, Clapperboard, Grid3x3, ArrowDown, ArrowUp, ChevronRight, Eye, EyeOff, Lightbulb, ListTree, Lock, Package, Plus, Search, Trash2, Unlock, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { api, type Filters } from "../lib/api";
import { carryLot, get, loadProjects, openProject, patch, set, toast, useStudio } from "../lib/store";
import type { Brick, CatSet, Idea, Lot, OwnedSet } from "../lib/types";
import { TRAVEL } from "../lib/where";
import { BrickPicture, Picture } from "./Picture";
import { cx, Dot, lift } from "./bits";
import { Books } from "./Books";
import { Ground } from "./Ground";
import { Motion } from "./Motion";
import { Objects } from "./Objects";

type Tab = "objects" | "tree" | "vault" | "ideas" | "books" | "ground" | "motion";

function toggle(which: "hidden" | "locked", name: string) { set((s) => { const n = new Set(s[which]); if (n.has(name)) n.delete(name); else n.add(name); return which === "hidden" ? { hidden: n } : { locked: n }; }); }

function Tree() {
  const scene = useStudio((s) => s.scene), hidden = useStudio((s) => s.hidden), locked = useStudio((s) => s.locked), spread = useStudio((s) => s.spread), picked = useStudio((s) => s.picked);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const groups = useMemo(() => {
    const g = new Map<string, Map<number, Brick[]>>();
    for (const b of scene?.bricks ?? []) {
      const steps = g.get(b.submodel) ?? g.set(b.submodel, new Map()).get(b.submodel)!;
      (steps.get(b.step) ?? steps.set(b.step, []).get(b.step)!).push(b);
    }
    return [...g].map(([name, steps]) => ({ name, n: [...steps.values()].reduce((a, l) => a + l.length, 0), steps: [...steps].sort((a, b) => a[0] - b[0]) }));
  }, [scene]);
  if (!scene) return <p className="empty">Open a build to see its parts.</p>;
  const move = (steps: [number, Brick[]][], k: number, d: number) => {
    const a = steps[k], b = steps[k + d];
    if (a && b) void patch([...a[1].map((x) => ({ op: "set" as const, id: x.id, step: b[0] })), ...b[1].map((x) => ({ op: "set" as const, id: x.id, step: a[0] }))], "Reordered steps");
  };
  return (
    <div className="tree">
      {groups.map(({ name, n, steps }) => (
        <section key={name} className={cx(hidden.has(name) && "off")}>
          <div className="node">
            <button className="tiny" aria-label={`Show steps of ${name}`} onClick={() => setOpen((o) => { const s = new Set(o); if (s.has(name)) s.delete(name); else s.add(name); return s; })}><ChevronRight size={13} className={cx("turn", open.has(name) && "down")} /></button>
            <button className="name" title={name} onClick={() => set({ picked: new Set(steps.flatMap(([, l]) => l.map((b) => b.id))) })}>{name}</button>
            <small className="mono">{n}</small>
            <button className="tiny" title={hidden.has(name) ? "Show" : "Hide"} onClick={() => toggle("hidden", name)}>{hidden.has(name) ? <EyeOff size={13} /> : <Eye size={13} />}</button>
            <button className={cx("tiny", locked.has(name) && "on")} title={locked.has(name) ? "Unlock" : "Lock against changes"} onClick={() => toggle("locked", name)}>{locked.has(name) ? <Lock size={13} /> : <Unlock size={13} />}</button>
          </div>
          {open.has(name) && (
            <div className="steps">
              <label className="spread"><span>Explode</span><input type="range" min={0} max={3} step={0.05} value={spread[name] ?? 1} style={{ "--at": `${((spread[name] ?? 1) / 3) * 100}%` } as React.CSSProperties} onChange={(e) => set((s) => ({ spread: { ...s.spread, [name]: +e.target.value }, explode: s.explode || 0.5 }))} /><b className="mono">{(spread[name] ?? 1).toFixed(1)}×</b></label>
              {steps.map(([step, list], k) => (
                <div key={step} className={cx("step", list.every((b) => picked.has(b.id)) && "on")}>
                  <button className="name" onClick={() => set({ picked: new Set(list.map((b) => b.id)) })}>Step {step}<span className="chips">{list.slice(0, 7).map((b) => <Dot key={b.id} color={b.color} size={8} />)}</span></button>
                  <small className="mono">{list.length}</small>
                  <button className="tiny" title="Earlier" disabled={k === 0} onClick={() => move(steps, k, -1)}><ArrowUp size={12} /></button>
                  <button className="tiny" title="Later" disabled={k === steps.length - 1} onClick={() => move(steps, k, 1)}><ArrowDown size={12} /></button>
                </div>
              ))}
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

function AddSet({ done }: { done: () => void }) {
  const [q, setQ] = useState(""), [found, setFound] = useState<CatSet[]>([]), [busy, setBusy] = useState("");
  useEffect(() => {
    if (q.trim().length < 2) { setFound([]); return; }
    let on = true;
    const t = setTimeout(() => void api.searchSets(q).then((r) => on && setFound(r)).catch((e) => toast(e.message, true)), 180);
    return () => { on = false; clearTimeout(t); };
  }, [q]);
  const add = async (s: CatSet) => {
    setBusy(s.set_num);
    try { await api.ingest(s.set_num); toast(`${s.name} is on the shelf`); done(); void api.fetchBooks(s.set_num).then(() => set((x) => ({ shelf: x.shelf + 1 }))).catch(() => {}); } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  return (
    <div className="addset">
      <div className="search"><Search size={13} /><input autoFocus placeholder="Set number or name" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {found.map((s) => (
        <button key={s.set_num} className="found" disabled={!!busy} onClick={() => void add(s)}>
          <Picture id="" img={s.img_url} />
          <span>{s.name}<small className="mono">{s.set_num} · {s.year} · {s.num_parts} pcs</small></span>{busy === s.set_num ? <i className="spin" /> : <Plus size={14} />}
        </button>
      ))}
    </div>
  );
}

function Vault() {
  const pid = useStudio((s) => s.scene?.project.project_id ?? ""), shelf = useStudio((s) => s.shelf), looks = useStudio((s) => s.looks);
  const [q, setQ] = useState(""), [bin, setBin] = useState(""), [cat, setCat] = useState(""), [color, setColor] = useState("");
  const [rows, setRows] = useState<Lot[]>([]), [sum, setSum] = useState({ lots: 0, pieces: 0 }), [f, setF] = useState<Filters | null>(null), [sets, setSets] = useState<OwnedSet[]>([]);
  const [adding, setAdding] = useState(false), [sure, setSure] = useState("");
  useEffect(() => { void Promise.all([api.filters(), api.sets()]).then(([a, b]) => { setF(a); setSets(b); }).catch((e) => toast(e.message, true)); }, [shelf]);
  useEffect(() => {
    let on = true;
    const t = setTimeout(() => void api.leftovers({ q, bin_label: bin, category: cat, color_id: color, project: pid }).then((r) => { if (on) { setRows(r.rows); setSum({ lots: r.total_lots, pieces: r.pieces }); } }).catch((e) => toast(e.message, true)), 120);
    return () => { on = false; clearTimeout(t); };
  }, [q, bin, cat, color, pid, shelf]);
  const more = async () => { const r = await api.leftovers({ q, bin_label: bin, category: cat, color_id: color, project: pid, offset: rows.length }); setRows([...rows, ...r.rows]); };
  const drop = async (n: string) => { try { await api.dropSet(n); setBin(""); set((s) => ({ shelf: s.shelf + 1 })); toast(`${n} left the shelf`); } catch (e) { toast((e as Error).message, true); } setSure(""); };
  const own = async (s: OwnedSet) => { try { await api.mine(s.set_num, !!s.is_sample); set((x) => ({ shelf: x.shelf + 1 })); } catch (e) { toast((e as Error).message, true); } };
  return (
    <div className="vault">
      {!TRAVEL && <div className="bags">
        {sets.map((s) => (
          <div key={s.set_num} className={cx("bag", bin === s.bin_label && "on")}>
            <button title={`${s.name}: ${s.free} of ${s.pieces} free`} onClick={() => setBin(bin === s.bin_label ? "" : s.bin_label)}><span>{s.name}</span><small className="mono">{s.free}/{s.pieces}</small><i className="fill" style={{ width: `${(s.free / Math.max(1, s.pieces)) * 100}%` }} /></button>
            {s.set_num !== "BUCKET" && <button className={cx("own", !s.is_sample && "on")} aria-pressed={!s.is_sample} title={s.is_sample ? "Not yours: its bricks go on shopping lists. Tap if you own it" : "Yours. Tap if you do not own it"} onClick={() => void own(s)}>{s.is_sample ? "Not mine" : "Mine"}</button>}
            <button className={cx("tiny", sure === s.set_num && "danger")} title={sure === s.set_num ? "Click again to take it off the shelf" : "Take off the shelf"} onClick={() => (sure === s.set_num ? void drop(s.set_num) : setSure(s.set_num))}><Trash2 size={12} /></button>
          </div>
        ))}
        <button className="addbag" onClick={() => setAdding(!adding)}>{adding ? <X size={13} /> : <Plus size={13} />}{adding ? "Close" : "Add a set"}</button>
      </div>}
      {adding && <AddSet done={() => { setAdding(false); set((s) => ({ shelf: s.shelf + 1 })); }} />}
      <div className="search"><Search size={13} /><input id="vault-search" placeholder="Find a brick" value={q} onChange={(e) => setQ(e.target.value)} />{q && <button className="tiny" aria-label="Clear" onClick={() => setQ("")}><X size={12} /></button>}</div>
      <div className="two">
        <select aria-label="Kind" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">All kinds</option>{f?.categories.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.n})</option>)}</select>
        <select aria-label="Colour" value={color} onChange={(e) => setColor(e.target.value)}><option value="">All colours</option>{f?.colors.map((c) => <option key={c.id} value={c.id}>{looks.get(c.id)?.name} ({c.n})</option>)}</select>
      </div>
      {TRAVEL ? <p className="sum"><b className="mono">{sum.lots}</b> bricks, as many as you like of each</p> : <p className="sum"><b className="mono">{sum.pieces}</b> free in <b className="mono">{sum.lots}</b> kinds</p>}
      <div className="lots">
        {rows.map((r) => (
          <div key={r.lot_id} className="lot" title="Drag into the build" onPointerDown={(e) => lift((at) => void carryLot(r, at), e)}>
            <BrickPicture ldraw={r.ldraw_id} color={r.color_id} /><span>{r.name}<small>{TRAVEL ? looks.get(r.color_id)?.name : `${looks.get(r.color_id)?.name} · ${(r.sets ?? 1) > 1 ? `in ${r.sets} sets` : r.bin_label}`}</small></span>{!TRAVEL && <b className="mono">{r.qty_free}</b>}
          </div>
        ))}
        {rows.length < sum.lots && <button className="more" onClick={() => void more()}>Show more</button>}
        {!rows.length && <p className="empty">{sets.length || TRAVEL ? "Nothing free matches." : "Add a set to fill the vault."}</p>}
      </div>
    </div>
  );
}

function Ideas() {
  const anchor = useStudio((s) => s.scene?.project.primary_set ?? null), shelf = useStudio((s) => s.shelf);
  const [q, setQ] = useState(""), [ideas, setIdeas] = useState<Idea[] | null>(null), [busy, setBusy] = useState("");
  useEffect(() => {
    let on = true;
    setIdeas(null);
    const t = setTimeout(() => void api.ideas(q, anchor).then((r) => on && setIdeas(r)).catch((e) => { if (on) { setIdeas([]); toast(e.message, true); } }), q ? 350 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [q, anchor, shelf]);
  const open = async (i: Idea) => {
    setBusy(i.set_num);
    try { const r = await api.create({ primary_set: i.set_num, official: true }); await loadProjects(); await openProject(r.project_id); } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  return (
    <div className="ideas">
      <div className="search"><Search size={13} /><input placeholder="Car, plane, castle…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      {ideas === null && [0, 1, 2, 3].map((k) => <div key={k} className="idea ghost" />)}
      {ideas?.map((i) => (
        <article key={i.set_num} className="idea">
          <header><b>{i.name}</b><span className="mono">{Math.round(i.share * 100)}%</span></header>
          <div className="meter"><i style={{ width: `${(i.exact / i.pieces) * 100}%` }} /><i className="near" style={{ width: `${((i.have - i.exact) / i.pieces) * 100}%` }} /></div>
          <small>{i.have} of {i.pieces} pieces on the shelf{i.have > i.exact ? `, ${i.have - i.exact} in another colour or mould` : ""}</small>
          {Object.keys(i.lacks).length > 0 && <small>Short on {Object.entries(i.lacks).slice(0, 3).map(([k, n]) => `${k} (${n})`).join(", ")}</small>}
          <button className="btn" disabled={!!busy} onClick={() => void open(i)}>{busy === i.set_num ? <i className="spin" /> : <Package size={13} />}Open model</button>
        </article>
      ))}
      {ideas?.length === 0 && <p className="empty">{get().free ? "No match. Try another word." : "The vault is empty."}</p>}
    </div>
  );
}

export function LeftDock({ open }: { open: boolean }) {
  const [tab, setTab] = useState<Tab>(TRAVEL ? "objects" : "vault");
  const tabs: [Tab, string, typeof Package, string][] = [["vault", "Bricks", Package, "t-r"], ["objects", "Objects", Blocks, "t-y"], ["tree", "Tree", ListTree, "t-g"], ["ideas", "Ideas", Lightbulb, "t-o"], ["books", "Books", BookOpen, "t-b"], ["ground", "Base", Grid3x3, "t-g"], ["motion", "Motion", Clapperboard, "t-p"]].filter(([id]) => !TRAVEL || (id !== "ideas" && id !== "books")) as [Tab, string, typeof Package, string][];
  return (
    <aside className={cx("dock left", !open && "shut")}>
      <nav role="tablist">{tabs.map(([id, name, I, color]) => <button key={id} role="tab" aria-selected={tab === id} className={cx(color, tab === id && "on")} onClick={() => { setTab(id); set({ onGround: id === "ground" }); }}><I size={17} /><span>{name}</span></button>)}</nav>
      <div className="scroll">{tab === "vault" ? <Vault /> : tab === "objects" ? <Objects /> : tab === "tree" ? <Tree /> : tab === "ideas" ? <Ideas /> : tab === "books" ? <Books /> : tab === "ground" ? <Ground /> : <Motion />}</div>
    </aside>
  );
}
