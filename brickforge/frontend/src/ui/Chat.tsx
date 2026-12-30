import { shrink } from "../lib/photo";
import { Corner, Thinking } from "./Thinking";
import { Bot, Check, Eraser, ImagePlus, List, SendHorizontal, Square, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { applyProposal, ask, brick, clearShot, discard, get, loadChat, set, takeBack, toast, useStudio } from "../lib/store";
import type { ChatLine, Reach } from "../lib/types";
import { cx, Dot } from "./bits";

const STARTERS = ["Build me a batmobile and tell me what to buy", "Drop in the frog", "Make a beach with palm trees under it", "What could I build with my bricks?", "Make this stronger"];
const REACH: [Reach, string, string][] = [["set", "This set", "Only bricks of the set this scene is for"], ["all", "My bricks", "Every free brick on the shelf"], ["any", "Any brick", "Dream build: any brick there is. Ask for the shopping list after"]];

/** A picture from the phone or the disk, small enough to send. */
const clear = async () => { try { await api.clearChat(); await loadChat(); } catch (e) { toast((e as Error).message, true); } };
let draft = "";
/** Where you type to the master builder; the same one in the panel and under the scene. */
export function Composer({ slim }: { slim?: boolean }) {
  const picked = useStudio((s) => s.picked), asking = useStudio((s) => s.asking), reach = useStudio((s) => s.reach), askFirst = useStudio((s) => s.askFirst);
  const [text, setText] = useState(draft), [photo, setPhoto] = useState<string | null>(null), field = useRef<HTMLTextAreaElement>(null);
  const write = (t: string) => { draft = t; setText(t); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); field.current?.focus(); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, []);
  const ids = [...picked], one = ids.length === 1 ? brick(ids[0]) : undefined;
  const send = async () => {
    const t = text.trim(), p = photo;
    if (!t || get().asking) return;
    write(""); setPhoto(null);
    if (!(await ask(t, p ?? undefined))) { write(t); setPhoto(p); }
  };
  return (
    <div className={cx("ask", asking && "busy", slim && "slim", slim && (text || photo || ids.length > 0) && "wide")}>
      {(ids.length > 0 || photo) && (
        <div className="clips">
          {ids.length > 0 && <span className="chip">{one ? <Dot color={one.color} size={11} /> : null}<span>{one ? one.name : `${ids.length} bricks`}</span><button aria-label="Clear selection" onClick={() => set({ picked: new Set() })}><X size={13} /></button></span>}
          {photo && <span className="chip photo"><img src={`data:image/webp;base64,${photo}`} alt="Your picture" /><button aria-label="Take the picture away" onClick={() => setPhoto(null)}><X size={13} /></button></span>}
        </div>
      )}
      <div className="line">
        <label className="tiny" title="Show it a picture" aria-label="Add a picture"><ImagePlus size={17} /><input type="file" accept="image/*" className="unseen" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void shrink(f).then((d) => setPhoto(d.split(",")[1])).catch(() => toast("That picture could not be read.", true)); }} /></label>
        <textarea ref={field} rows={1} aria-label="Message to the master builder" placeholder={ids.length ? "Change these bricks…" : slim ? "Ask me to build…" : "Ask me to build something…"} value={text} enterKeyHint="send" onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } else if (e.key === "Escape") field.current?.blur(); e.stopPropagation(); }} />
        {asking ? <button className="round stop" title="Stop" aria-label="Stop" onClick={() => void api.stopChat()}><Square size={13} fill="currentColor" /></button> : <button className="round" title="Send" aria-label="Send" disabled={!text.trim()} onClick={() => void send()}><SendHorizontal size={16} /></button>}
      </div>
      {!slim && (
        <div className="how">
          <div className="seg small" role="group" aria-label="Which bricks it may use">{REACH.map(([id, name, why]) => <button key={id} className={cx(reach === id && "on")} aria-pressed={reach === id} title={why} onClick={() => set({ reach: id })}>{name}</button>)}</div>
          <label className="switch" title="Shows a change of your bricks before it is made"><input type="checkbox" checked={askFirst} onChange={(e) => set({ askFirst: e.target.checked })} /><i />Ask first</label>
          <button className="tiny wipe" title="Start a new conversation" aria-label="New chat" disabled={asking} onClick={() => void clear()}><Eraser size={16} /></button>
        </div>
      )}
    </div>
  );
}

/** Keep it or not: a change that waits for a yes. */
export function Verdict() {
  const p = useStudio((s) => s.proposal), saving = useStudio((s) => s.saving);
  if (!p) return null;
  return (
    <div className="verdict"><span className="add">+{p.added.length}</span><span className="sub">−{p.removed.length}</span><span className="mov">~{p.moved.length + p.swapped.length}</span><span className="grow" />
      <button className="btn go" disabled={saving} onClick={() => void applyProposal()}><Check size={15} />Keep it</button><button className="btn" onClick={() => { discard(); clearShot(); }}>No thanks</button></div>
  );
}

function Line({ m, last }: { m: ChatLine; last: boolean }) {
  const now = useStudio((s) => s.scene), steps = m.steps ?? [];
  const fresh = !!m.after && !!m.before && now?.project.project_id === m.pid && now?.rev === m.after;
  return (
    <div className={cx("say", m.role, m.bad && "bad")}>
      <p>{m.text}</p>
      {last && m.role === "ai" && <Verdict />}
      {(m.link || fresh || steps.length > 0) && (
        <div className="under">
          {m.link && <a className="btn go" href={m.link} target="_blank" rel="noreferrer"><List size={14} />Shopping list</a>}
          {fresh && <button className="btn" onClick={() => void takeBack(m)}><Undo2 size={14} />Undo</button>}
          {steps.length > 0 && <details><summary>How it went</summary>{steps.map((s, k) => <small key={k} className={s.kind}>{s.text}</small>)}</details>}
        </div>
      )}
    </div>
  );
}

export function Chat() {
  const chat = useStudio((s) => s.chat), steps = useStudio((s) => s.steps), asking = useStudio((s) => s.asking), end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [chat.length, steps.length, asking]);
  return (
    <div className="chat">
      <div className="scroll talk" aria-live="polite">
        {!chat.length && (
          <div className="hello"><span className="face"><Bot size={34} /></span><h3>Hi, I'm your master builder</h3><p>Tell me what to build, change or find. I do it right here in your scene.</p>
            {STARTERS.map((t) => <button key={t} className="starter" onClick={() => void ask(t)}>{t}</button>)}</div>
        )}
        {chat.map((m, k) => <Line key={m.id} m={m} last={k === chat.length - 1} />)}
        {asking && <div className="say ai busy"><Thinking /></div>}
        <div ref={end} />
      </div>
      <Composer />
    </div>
  );
}

/** What the builder last said, over the scene, while its panel is closed. */
export function Bubble() {
  const chat = useStudio((s) => s.chat), asking = useStudio((s) => s.asking), m = chat[chat.length - 1], [gone, setGone] = useState(m?.id ?? 0);
  useEffect(() => { if (asking || !m || m.role !== "ai") return; const t = setTimeout(() => setGone(m.id), 14000); return () => clearTimeout(t); }, [m?.id, asking]);
  const first = useRef(true);
  useEffect(() => { if (first.current && m) { first.current = false; if (!asking) setGone(m.id); } }, [m?.id]);
  const open = () => set({ right: true, side: "chat", ...(innerWidth <= 900 ? { left: false } : {}) });
  if (asking) return <Corner open={open} />;
  if (!m || m.role !== "ai" || m.id <= gone) return null;
  return <div className="corner"><span className={cx("thought", "said", m.bad ? "t-oops" : "t-thought")}><i className="nubs" /><button className="words" onClick={open}>{m.text}</button><button className="tiny" aria-label="Close" onClick={() => setGone(m.id)}><X size={13} /></button></span></div>;
}
