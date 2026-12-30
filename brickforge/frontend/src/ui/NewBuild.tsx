import { TRAVEL } from "../lib/where";
import { Download, FileUp, Plus, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { startPlace, useCity } from "../lib/city";
import { addToScene, arrive, getSet, loadProjects, openProject, set, setItem, toast, useStudio } from "../lib/store";
import type { CatSet, Item, Kit } from "../lib/types";
import { AddOrAlone, Added } from "./AddOrAlone";
import { cx } from "./bits";
import { KitLook } from "./KitLook";
import { Picture } from "./Picture";

/** Every kit that can be opened in 3D in one list, each of them once. A search also finds sets that nobody has drawn yet: those come as loose bricks. */
export function NewBuild({ add: first }: { add: boolean }) {
  const box = useRef<HTMLDialogElement>(null), end = useRef<HTMLDivElement>(null), [q, setQ] = useState(""), [theme, setTheme] = useState(""), [themes, setThemes] = useState<[string, number][]>([]);
  const [rows, setRows] = useState<Kit[] | null>(null), [total, setTotal] = useState(0), [loose, setLoose] = useState<CatSet[]>([]), [pick, setPick] = useState<Kit | null>(null), [mine, setMine] = useState(false), [asked, setAsked] = useState("");
  const [models, setModels] = useState<{ file: string; title: string; author: string }[]>([]), [busy, setBusy] = useState(""), [name, setName] = useState("");
  const city = useCity((s) => s.on), some = useStudio((s) => !!s.scene) || city, [want, setAdd] = useState(first), add = some && want, [names, setNames] = useState<string[]>([]);
  const close = () => set({ dialog: null }), drawn = !!pick && pick.id !== "loose", kit = !!pick?.id.startsWith("kit:");
  useEffect(() => { box.current?.showModal(); }, []);
  useEffect(() => {
    let on = true;
    const t = setTimeout(() => {
      void api.kits(q, theme, 0).then((r) => { if (on) { setRows(r.rows); setAsked(q); setTotal(r.total); setThemes(r.themes); } }).catch((e) => on && toast(e.message, true));
      if (q.trim().length > 1 && !theme) void api.searchSets(q).then((r) => on && setLoose(r.filter((s) => !s.has_model))).catch(() => {}); else setLoose([]);
    }, q ? 180 : 0);
    return () => { on = false; clearTimeout(t); };
  }, [q, theme]);
  useEffect(() => {
    if (!rows || rows.length >= total || !end.current) return;
    let on = true;
    const eye = new IntersectionObserver((seen) => { if (!seen[0].isIntersecting) return; eye.disconnect(); void api.kits(q, theme, rows.length).then((r) => on && setRows([...rows, ...r.rows])).catch(() => {}); }, { rootMargin: "500px" });
    eye.observe(end.current);
    return () => { on = false; eye.disconnect(); };
  }, [rows, total]);
  useEffect(() => {
    setModels([]);
    if (!pick?.owned || !pick.id.startsWith("set:")) return;
    let on = true;
    void api.models(pick.set_num!).then((m) => on && setModels(m)).catch((e) => on && toast(e.message, true));
    return () => { on = false; };
  }, [pick]);
  const go = async (what: string, body: Parameters<typeof api.create>[0]) => {
    setBusy(what);
    try {
      const r = await api.create(body), before = useStudio.getState().scene?.project.name;
      await loadProjects();
      close();
      await openProject(r.project_id);
      arrive(before);
      const n = Object.keys(r.skipped ?? {}).length;
      if (n) toast(`${n} part ${n === 1 ? "shape is" : "shapes are"} not in the library and left out: ${Object.keys(r.skipped!).slice(0, 3).join(", ")}`, true);
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  const take = async (k: Kit) => {
    if (kit) return go(k.id, { kit: +k.id.slice(4) });
    setBusy(k.id);
    try { await getSet({ set_num: k.set_num!, name: k.title, has_model: drawn, owned: k.owned }, mine); close(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  /** Beside what stands in the scene, or in hand for the city. The page stays open for the next one. */
  const put = async (k: Kit, file?: string) => {
    setBusy(file ?? k.id);
    try {
      const item: Item = kit ? { kind: "kit", id: k.id.slice(4) } : file ? { kind: "official", set_num: k.set_num!, id: file } : await setItem(k.set_num!, k.owned, mine);
      if (city) { close(); startPlace(item, k.title); } else if (await addToScene([item])) { setNames((n) => [...n, k.title]); setPick(null); }
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  const file = async (f: File | undefined) => {
    if (!f) return;
    try { await go("file", { name: f.name.replace(/\.(mpd|ldr|dat|io|lxf)$/i, ""), ldraw: TRAVEL ? await f.text() : await api.open(f), primary_set: null }); } catch (e) { toast(String((e as Error).message), true); }
  };
  const label = (m: { file: string; title: string }) => m.file.replace(/\.(mpd|ldr)$/i, "").split(/[_/]/).pop() ?? m.title;
  const known = new Set(rows?.map((k) => k.set_num)), bare = (asked === q ? loose : []).filter((s) => !known.has(s.set_num)).map((s): Kit => ({ id: "loose", set_num: s.set_num, title: s.name, theme: s.theme ?? "", year: s.year, pieces: s.num_parts, img: s.img_url, source: "", author: "", licence: "", link: "", owned: s.owned }));
  const card = (k: Kit) => (
    <button key={k.id === "loose" ? k.set_num : k.id} className={cx(pick?.id === k.id && pick.set_num === k.set_num && "on")} onClick={() => setPick(k)}>
      <Picture id={k.id.replace(":", "/")} img={k.img} make={k.id.startsWith("kit:") ? async () => (await api.kitBricks(k.id)).bricks : undefined} />
      <span>{k.title}<small>{[k.set_num, k.year || null, `${k.pieces} pcs`, k.shaky && "some bricks float"].filter(Boolean).join(" · ")}</small></span>{k.owned && <em className="mine">On your shelf</em>}
    </button>
  );
  return (
    <dialog ref={box} className="dialog gallery" onClose={close} onClick={(e) => { if (e.target === box.current) close(); }}>
      <div className="dbody">
        <header><h2>Kits</h2>{rows && <small className="mono">{total.toLocaleString()} {total === 1 ? "kit" : "kits"} in 3D</small>}<button className="round" aria-label="Close" onClick={close}><X size={18} /></button></header>
        {some && !city && <AddOrAlone add={add} onAdd={setAdd} />}
        <div className="search"><Search size={16} /><input autoFocus={matchMedia("(pointer: fine)").matches} placeholder="Number, name or theme" value={q} onChange={(e) => { setQ(e.target.value); setPick(null); }} />{q && <button className="tiny" aria-label="Clear" onClick={() => { setQ(""); setPick(null); }}><X size={14} /></button>}</div>
        {(themes.length > 1 || theme) && <div className="themes">{[["", themes.reduce((n, t) => n + t[1], 0)] as [string, number], ...themes].map(([t, n]) => <button key={t} className={cx(t === theme && "on")} onClick={() => { setTheme(t); setPick(null); }}>{t || "All"}<small>{n}</small></button>)}</div>}
        <div className="picklist">
          {rows?.map(card)}
          <div ref={end} className="end" />
          {bare.length > 0 && <><h4>Bricks only, nobody has drawn these yet</h4>{bare.map(card)}</>}
          {!rows && <p className="empty">Opening the catalogue</p>}{rows && !rows.length && !bare.length && <p className="empty">No kit with that name.</p>}
        </div>
        {pick && (
          <KitLook kit={pick} close={() => setPick(null)}>
            {add && <button className="btn go big" disabled={!!busy} onClick={() => void put(pick)}>{busy === pick.id ? <><i className="spin" />Getting every brick</> : <><Plus size={18} /><span>{city ? "Put it in the city" : "Add to my scene"}</span></>}</button>}
            {!add && <button className="btn go big" disabled={!!busy} onClick={() => void take(pick)}>{busy === pick.id ? <><i className="spin" />Getting every brick</> : <><Download size={17} /><span>{pick.owned || kit ? "Build" : drawn ? "Download" : "Download the bricks of"} {pick.title}</span></>}</button>}
            {!pick.owned && !kit && <label className="switch"><input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /><i />I own this set</label>}
            {models.length > 1 && models.map((m) => <button key={m.file} className="btn" disabled={!!busy} title={`By ${m.author}`} onClick={() => add ? void put(pick, m.file) : void go(m.file, { primary_set: pick.set_num, official: true, model_file: m.file })}>{label(m)}</button>)}
            {kit && <small>{pick.author ? `By ${pick.author}, ` : ""}from {pick.link ? <a href={pick.link} target="_blank" rel="noreferrer">{pick.source}</a> : pick.source}{pick.licence && `. ${pick.licence}`}</small>}
          </KitLook>
        )}
        {add && <Added names={names} busy={!!busy} done={close} />}
        {!add && <footer>
          <input placeholder="Name for an empty build" value={name} onChange={(e) => setName(e.target.value)} />
          <button className="btn" disabled={!!busy || !name.trim()} onClick={() => void go("empty", { name: name.trim(), primary_set: null })}>Start empty</button>
          <label className="btn"><FileUp size={14} />Open file<input type="file" accept={TRAVEL ? ".mpd,.ldr,.dat" : ".mpd,.ldr,.dat,.io,.lxf"} className="unseen" onChange={(e) => void file(e.target.files?.[0])} /></label>
        </footer>}
      </div>
    </dialog>
  );
}
