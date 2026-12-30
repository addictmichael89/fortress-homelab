import { Bot, Check, Info, RefreshCw, Sparkles, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { applyProposal, brick, clearShot, discard, patch, shoot, useStudio } from "../lib/store";
import type { Lot, Role } from "../lib/types";
import { TRAVEL } from "../lib/where";
import { cx, Dot, useColor } from "./bits";
import { Chat } from "./Chat";
import { BrickPicture } from "./Picture";

const ROLE: Record<Role, string> = { core_structural: "Core", joint: "Joint", shell: "Shell", detail: "Detail" };
const FLAG: Record<string, string> = { collision: "Shares space with another brick", floating: "Joined to nothing", unstable: "Makes the build tip", high_stress: "Overloaded", unknown: "No shape data" };

function One({ id }: { id: string }) {
  const scene = useStudio((s) => s.scene)!, b = brick(id), swapping = useStudio((s) => s.swapping), color = useColor(b?.color);
  const [swaps, setSwaps] = useState<Lot[] | null>(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!b) return;
    let on = true;
    setSwaps(null);
    void api.swaps(b.part, b.color, scene.project.primary_set).then((r) => on && setSwaps(r)).catch(() => on && setSwaps([]));
    return () => { on = false; };
  }, [b?.part, b?.color, scene.rev]);
  useEffect(() => { if (swapping) list.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [swapping]);
  const near = useMemo(() => (scene.physics.hot ?? []).filter((h) => h.a === id || h.b === id).slice(0, 4), [scene, id]);
  if (!b) return null;
  return (
    <div className="inspect">
      <div className="who"><BrickPicture ldraw={b.ldraw} color={b.color} size={76} /><div><b>{b.name}</b><small className="mono">{b.part}</small></div></div>
      {b.flag !== "ok" && <p className="warn">{FLAG[b.flag]}</p>}
      <dl>
        <dt>Colour</dt><dd>{color}</dd>
        {!TRAVEL && <><dt>From</dt><dd className={cx(b.lot === null && "gap", b.set !== scene.project.primary_set && b.lot !== null && "lent")}>{b.lot !== null ? <>{b.bin}<small className="mono">{b.set}</small></> : b.with_figure ? "Comes with the figure" : "Not on the shelf"}</dd></>}
        <dt>Role</dt><dd><select value={b.role} aria-label="Role" onChange={(e) => void patch([{ op: "set", id, role: e.target.value as Role }], "Changed role")}>{Object.entries(ROLE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></dd>
        <dt>Step</dt><dd className="mono">{b.step}</dd>
        {!TRAVEL && <><dt>Load</dt><dd><span className="load"><i style={{ width: `${Math.min(100, b.stress * 100)}%` }} className={cx(b.stress > 0.8 ? "bad" : b.stress > 0.4 ? "mid" : "low")} /></span><span className="mono">{Math.round(b.stress * 100)}%</span></dd></>}
        {near.length > 0 && <><dt>Strained at</dt><dd>{near.map((h) => <small key={h.a + h.b}>{brick(h.a === id ? h.b : h.a)?.name} {Math.round(h.load * 100)}%</small>)}</dd></>}
      </dl>
      <div className="swaps" ref={list}>
        <h4><RefreshCw size={12} /> {TRAVEL ? "Swap for another" : "Swap with a leftover"}</h4>
        {swaps === null && <i className="spin" />}
        {swaps?.length === 0 && <p className="empty">Nothing else fits here.</p>}
        {swaps?.slice(0, 24).map((r) => (
          <button key={r.lot_id} className="lot" onClick={() => void patch([{ op: "swap", id, lot_id: r.lot_id }], `Swapped to ${r.name}`)}><BrickPicture ldraw={r.ldraw_id} color={r.color_id} /><span>{r.name}<small>{r.bin_label}</small></span>{!TRAVEL && <b className="mono">{r.qty_free}</b>}</button>
        ))}
      </div>
    </div>
  );
}

function Many({ ids }: { ids: string[] }) {
  const rows = useMemo(() => { const m = new Map<string, { name: string; ldraw: string; color: number; n: number }>(); for (const i of ids) { const b = brick(i); if (b) { const k = b.part + b.color; const r = m.get(k); if (r) r.n++; else m.set(k, { name: b.name, ldraw: b.ldraw, color: b.color, n: 1 }); } } return [...m.values()].sort((a, b) => b.n - a.n); }, [ids]);
  return <div className="inspect"><h4>{ids.length} bricks selected</h4>{rows.slice(0, 60).map((r) => <div key={r.name + r.color} className="lot still"><BrickPicture ldraw={r.ldraw} color={r.color} /><span>{r.name}</span><b className="mono">{r.n}</b></div>)}</div>;
}

function Build() {
  const scene = useStudio((s) => s.scene);
  if (!scene) return <p className="empty">Nothing open.</p>;
  const p = scene.physics, faults = [...(p.collisions ?? []).map((c) => ({ ids: [c.a, c.b], text: "share the same space" })), ...(p.floating ?? []).map((f) => ({ ids: f, text: `${f.length === 1 ? "brick is" : "bricks are"} joined to nothing` }))];
  return (
    <div className="inspect">
      <h4>Whole build</h4>
      <dl><dt>Pieces</dt><dd className="mono">{scene.count.pieces}</dd>{!TRAVEL && <><dt>Weight</dt><dd className="mono">{p.grams ? `${Math.round(p.grams)} g` : "–"}</dd><dt>Joints</dt><dd className="mono">{p.joints ?? "–"}</dd><dt>Top load</dt><dd className="mono">{p.max_stress !== undefined ? `${Math.round(p.max_stress * 100)}%` : "–"}</dd></>}<dt>Last change</dt><dd>{scene.summary}</dd></dl>
      {faults.slice(0, 12).map((f, k) => <button key={k} className="fault" onClick={() => useStudio.setState({ picked: new Set(f.ids) })}>{f.ids.length > 1 && f.text.startsWith("share") ? `${brick(f.ids[0])?.name} and ${brick(f.ids[1])?.name}` : f.ids.length} {f.text}</button>)}
      <p className="hint">Click a brick to inspect it. Shift-click adds more.</p>
    </div>
  );
}

function Diff() {
  const p = useStudio((s) => s.proposal)!, saving = useStudio((s) => s.saving), shooting = useStudio((s) => s.shooting);
  const up = p.load_after - p.load_before;
  return (
    <div className="diff">
      <h4><Sparkles size={13} /> Proposal</h4>
      <p>{p.plan}</p>
      <div className="tally"><span className="add">+{p.added.length}</span><span className="sub">−{p.removed.length}</span><span className="mov">~{p.moved.length + p.swapped.length}</span><small>top load {Math.round(p.load_before * 100)}% → <b className={cx(up > 0.02 ? "gap" : "own")}>{Math.round(p.load_after * 100)}%</b></small></div>
      {p.picks.map((x) => <div key={x.ldraw + x.color + x.bin} className="lot still"><Dot color={x.color} size={14} /><span>{x.name}<small className={cx(x.borrowed && "lent")}>{x.borrowed ? "borrowed from " : ""}{x.bin}</small></span><b className="mono">{x.qty}</b></div>)}
      {p.critic && <p className={cx("critic", p.critic.good ? "good" : "bad")}>{p.critic.says}</p>}
      <div className="acts">
        <button className="btn go" disabled={saving} onClick={() => void applyProposal()}><Check size={14} />Keep it</button>
        <button className="btn" disabled={shooting} onClick={() => { useStudio.setState({ mode: "cycles" }); void shoot(); }}>Preview</button>
        <button className="btn" onClick={() => { discard(); clearShot(); }}><X size={14} />No thanks</button>
      </div>
      <details><summary>Script, {p.rounds} {p.rounds === 1 ? "try" : "tries"}</summary><pre>{p.script}</pre></details>
    </div>
  );
}

export function RightDock() {
  const open = useStudio((s) => s.right), side = useStudio((s) => s.side), picked = useStudio((s) => s.picked), proposal = useStudio((s) => s.proposal), scene = useStudio((s) => s.scene);
  const ids = useMemo(() => [...picked], [picked]);
  return (
    <aside className={cx("dock right", !open && "shut")} aria-hidden={!open}>
      <nav role="tablist">{!TRAVEL && <button role="tab" aria-selected={side === "chat"} className={cx("t-y", side === "chat" && "on")} onClick={() => useStudio.setState({ side: "chat" })}><Bot size={17} /><span>AI builder</span></button>}
        <button role="tab" aria-selected={side === "details"} className={cx("t-b", side === "details" && "on")} onClick={() => useStudio.setState({ side: "details" })}><Info size={17} /><span>{ids.length ? `Details (${ids.length})` : "Details"}</span></button></nav>
      {side === "chat" ? <Chat /> : <div className="scroll">{proposal && <Diff />}{scene && ids.length === 1 ? <One id={ids[0]} key={ids[0]} /> : ids.length > 1 ? <Many ids={ids} /> : <Build />}</div>}
    </aside>
  );
}
