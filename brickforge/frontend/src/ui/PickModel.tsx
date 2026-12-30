import { Check, House, Plus, RefreshCw, Search, Smartphone, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { startPlace, useCity } from "../lib/city";
import { addToScene, loadProjects, openProject, set, toast, useStudio } from "../lib/store";
import { travelKits } from "../lib/travel";
import type { Item, Kit, ObjectList } from "../lib/types";
import { AddOrAlone, Added } from "./AddOrAlone";
import { cx } from "./bits";
import { BuildPicture, ModelPicture, Picture } from "./Picture";

interface Row { id: string; title: string; small: string; item: Item; img: string | null; picture: React.ReactNode }
type Home = Awaited<ReturnType<typeof travelKits.builds>>;
const PHONE = "On this phone", HOME = "My builds at home";

/** The travel app's kits: the whole big list from the studio at home, what is already on this phone, and one's own builds. Any number of them for the open scene, or one alone. */
export function PickModel({ add: first }: { add: boolean }) {
  const box = useRef<HTMLDialogElement>(null), end = useRef<HTMLDivElement>(null), [here, setHere] = useState<ObjectList | null>(null), [busy, setBusy] = useState(""), [q, setQ] = useState(""), [names, setNames] = useState<string[]>([]);
  const [shelf, setShelf] = useState(""), [kits, setKits] = useState<Kit[] | null>(null), [total, setTotal] = useState(0), [themes, setThemes] = useState<[string, number][]>([]), [away, setAway] = useState(""), [again, setAgain] = useState(0), [home, setHome] = useState<Home>([]);
  const now = useStudio((s) => s.scene?.project.project_id), city = useCity((s) => s.on), some = !!now || city, [want, setAdd] = useState(first), add = some && want;
  const big = shelf !== PHONE && shelf !== HOME && !away, close = () => set({ dialog: null });
  useEffect(() => { box.current?.showModal(); void api.objects().then(setHere).catch((e) => toast(e.message, true)); }, []);
  useEffect(() => { void travelKits.builds().then((b) => setHome(b.filter((x) => x.pieces))).catch(() => {}); }, [again]);
  useEffect(() => {
    if (shelf === PHONE || shelf === HOME) return;
    let on = true;
    const t = setTimeout(() => void travelKits.list(q, shelf, 0).then((r) => { if (on) { setKits(r.rows); setTotal(r.total); setThemes(r.themes); setAway(""); } }).catch((e) => { if (on) { setKits(null); setAway((e as Error).message); } }), q ? 220 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [q, shelf, again]);
  useEffect(() => {
    if (!big || !kits || kits.length >= total || !end.current) return;
    let on = true;
    const eye = new IntersectionObserver((seen) => { if (!seen[0].isIntersecting) return; eye.disconnect(); void travelKits.list(q, shelf, kits.length).then((r) => on && setKits([...kits, ...r.rows])).catch(() => {}); }, { rootMargin: "600px" });
    eye.observe(end.current);
    return () => { on = false; eye.disconnect(); };
  }, [kits, total, big]);

  const take = async (r: Row) => {
    if (busy) return;
    setBusy(r.id);
    try {
      if (r.item.kind === "official") await travelKits.fetch(r.item.id!, r.img);
      if (city) { close(); startPlace(r.item, r.title); }
      else if (add) { if (await addToScene([r.item])) setNames((n) => [...n, r.title]); }
      else { const made = await api.create({ official: true, model_file: r.item.id }); await loadProjects(); close(); await openProject(made.project_id); }
      void api.objects().then(setHere);
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  const empty = async () => { try { const r = await api.create({ name: "My build" }); await loadProjects(); close(); await openProject(r.project_id); set({ left: true }); } catch (e) { toast((e as Error).message, true); } };

  const fits = (t: string, s = "") => q.toLowerCase().split(/\s+/).every((w) => `${t} ${s}`.toLowerCase().includes(w));
  const row = (k: Kit): Row => ({ id: k.id, title: k.title, small: [k.set_num, k.year || null, `${k.pieces.toLocaleString()} bricks`].filter(Boolean).join(" · "), item: { kind: "official", id: k.id }, img: k.img,
    picture: <Picture id={k.id.replace(":", "/")} img={k.img} make={k.id.startsWith("kit:") ? () => travelKits.bricks(k.id) : undefined} /> });
  const sections: { name: string; rows: Row[] }[] = big ? [{ name: "", rows: kits?.map(row) ?? [] }]
    : shelf === HOME ? [{ name: "", rows: home.filter((b) => fits(b.name)).map((b) => ({ id: b.project_id, title: b.name, small: `${b.pieces.toLocaleString()} bricks`, item: { kind: "official", id: `home:${b.project_id}.${b.head_rev}` }, img: b.box, picture: <Picture id={`build/${b.project_id}/${b.head_rev}`} img={b.box} make={() => travelKits.look(`home:${b.project_id}.${b.head_rev}`)} /> })) }]
    : [...(add ? [{ name: "My builds", rows: (here?.builds ?? []).filter((b) => (city || b.project_id !== now) && fits(b.name)).map((b): Row => ({ id: b.project_id, title: b.name, small: `${b.pieces.toLocaleString()} bricks`, item: { kind: "build", id: b.project_id }, img: null, picture: <BuildPicture id={b.project_id} rev={b.head_rev} box={b.box} /> })) }] : []),
      ...(here?.sets ?? []).map((s) => ({ name: s.name, rows: s.models.filter((m) => fits(m.title, s.name)).map((m): Row => ({ id: m.id, title: m.title, small: `${(m.pieces ?? 0).toLocaleString()} bricks`, item: { kind: "official", set_num: s.set_num, id: m.id }, img: m.img ?? null, picture: <ModelPicture item={{ kind: "official", id: m.id }} img={m.img} /> })) }))].filter((s) => s.rows.length);
  const chip = (id: string, name: React.ReactNode, n?: number) => <button key={id} className={cx(shelf === id && "on")} onClick={() => { setShelf(id); if (id === "" && away) setAgain((x) => x + 1); }}>{name}{n !== undefined && <small>{n.toLocaleString()}</small>}</button>;
  return (
    <dialog ref={box} className="dialog models-dialog" onClose={close} onCancel={(e) => { if (!some) e.preventDefault(); }}>
      <div className="dbody">
        <header><h2>{some ? "Kits" : "Pick a model"}</h2>{some && <button className="round" aria-label="Close" onClick={close}><X size={18} /></button>}</header>
        {some && !city && <AddOrAlone add={add} onAdd={setAdd} />}
        {!add && <button className="bigbtn y" disabled={!!busy} onClick={() => void empty()}><Plus size={22} strokeWidth={3} />Start with an empty table</button>}
        <div className="search"><Search size={16} /><input placeholder="Car, castle, Star Wars, 7249" aria-label="Search kits" value={q} onChange={(e) => setQ(e.target.value)} />{q && <button className="tiny" aria-label="Clear" onClick={() => setQ("")}><X size={14} /></button>}</div>
        <div className="themes">
          {chip("", "All kits", away ? undefined : themes.reduce((n, t) => n + t[1], 0) || undefined)}{chip(PHONE, <><Smartphone size={14} />{PHONE}</>)}{home.length > 0 && chip(HOME, <><House size={14} />{HOME}</>, home.length)}
          {!away && themes.map(([t, n]) => chip(t, t, n))}
        </div>
        {away && shelf !== PHONE && shelf !== HOME && <p className="awaynote">{away}<button className="btn" onClick={() => setAgain((x) => x + 1)}><RefreshCw size={14} />Try again</button></p>}
        <div className="objects">
          {sections.map((s) => <section key={s.name}>{s.name && <h4>{s.name}</h4>}<div className="things">{s.rows.map((r) => (
            <button key={r.id} className={cx("thing", busy === r.id && "getting")} disabled={!!busy} onClick={() => void take(r)}>{r.picture}{busy === r.id && <i className="spin" />}<span>{r.title}<small>{r.small}{big && travelKits.has(r.id) && <Check size={12} aria-label="On this phone" />}</small></span></button>))}</div></section>)}
          {big && !kits && <p className="empty">Opening the big list</p>}
          {(big ? kits && !kits.length : here && !sections.some((s) => s.rows.length)) && <p className="empty">No kit with that name.</p>}
          <div ref={end} className="end" />
        </div>
        {add && <Added names={names} busy={!!busy} done={close} />}
      </div>
    </dialog>
  );
}
