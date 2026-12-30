import { Blocks, ChevronLeft, ChevronRight, Download, X } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { get, loadProjects, openProject, set, toast, useStudio } from "../lib/store";
import type { Book, BookSet, Plan } from "../lib/types";
import { cx } from "./bits";

const leaf = (s: string, b: string, n: number) => `/api/books/${s}/${b}/${n}.jpg`;
/** The plan a page belongs to: the last one that starts on or before it. */
const plan = (b: Book, page: number) => [...b.contents].reverse().find((c) => c.page <= page);

async function build(set_num: string, plan: Plan) {
  try {
    await loadProjects();
    const have = get().projects.find((p) => p.name === plan.title && p.primary_set === set_num);
    if (have) return await openProject(have.project_id);
    const r = await api.create({ primary_set: set_num, plan: plan.id });
    await loadProjects();
    await openProject(r.project_id);
  } catch (e) { toast((e as Error).message, true); }
}
const planAt = (all: Plan[], b: Book, page: number) => { const c = plan(b, page); return c && all.find((p) => p.book === b.id && p.page === c.page); };

export function Books() {
  const shelf = useStudio((s) => s.shelf), open = useStudio((s) => s.book), [sets, setSets] = useState<BookSet[] | null>(null), [busy, setBusy] = useState("");
  useEffect(() => { void api.books().then(setSets).catch((e) => toast(e.message, true)); }, [shelf]);
  const fetchFor = async (n: string) => { setBusy(n); try { await api.fetchBooks(n); setSets(await api.books()); } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); } };
  return (
    <div>
      {sets?.map((s) => (
        <section key={s.set_num} className="booklist">
          <h4>{s.name}<small className="mono">{s.set_num}</small></h4>
          {s.books.map((b) => (
            <div key={b.id} className={cx("bookrow", open?.id === b.id && "on")}>
              <button onClick={() => set({ book: { set_num: s.set_num, id: b.id, page: 1 } })}><img src={leaf(s.set_num, b.id, 1)} alt="" loading="lazy" /><span>{b.title}<small>{b.pages} pages</small></span></button>
              {b.contents.length > 0 && <div className="plans">{b.contents.map((c) => { const ready = s.plans.some((p) => p.book === b.id && p.page === c.page); return <button key={c.name} className={cx(ready && "ready")} title={ready ? "Can be built in 3D" : undefined} onClick={() => set({ book: { set_num: s.set_num, id: b.id, page: c.page } })}>{ready && <Blocks size={11} />}{c.name}</button>; })}</div>}
            </div>
          ))}
          {!s.books.length && <button className="addbag" disabled={!!busy} onClick={() => void fetchFor(s.set_num)}>{busy === s.set_num ? <i className="spin" /> : <Download size={13} />}Get its building books</button>}
        </section>
      ))}
      {sets?.length === 0 && <p className="empty">Add a set to get its books.</p>}
    </div>
  );
}

export function BookPanel() {
  const at = useStudio((s) => s.book), [book, setBook] = useState<Book | null>(null), [ready, setReady] = useState<Plan[]>([]), [busy, setBusy] = useState(false);
  useEffect(() => { if (at) void api.books().then((all) => { const s = all.find((x) => x.set_num === at.set_num); setReady(s?.plans ?? []); setBook(s?.books.find((b) => b.id === at.id) ?? null); }).catch((e) => toast(e.message, true)); }, [at?.id, at?.set_num]);
  if (!at || !book || book.id !== at.id) return null;
  const go = (n: number) => set({ book: { ...at, page: Math.min(book.pages, Math.max(1, n)) } }), now = plan(book, at.page), model = planAt(ready, book, at.page);
  return (
    <div className="book" tabIndex={-1} onKeyDown={(e) => { if (e.key === "ArrowRight") go(at.page + 1); else if (e.key === "ArrowLeft") go(at.page - 1); }}>
      <header><b>{book.title}{now ? `: ${now.name}` : ""}</b>
        {model && <button className="btn go" disabled={busy} onClick={() => { setBusy(true); void build(at.set_num, model).finally(() => setBusy(false)); }}>{busy ? <i className="spin" /> : <Blocks size={13} />}Build in 3D</button>}
        <button className="tiny" title="Page back" disabled={at.page === 1} onClick={() => go(at.page - 1)}><ChevronLeft size={16} /></button><span className="mono">{at.page}/{book.pages}</span>
        <button className="tiny" title="Next page" disabled={at.page === book.pages} onClick={() => go(at.page + 1)}><ChevronRight size={16} /></button>
        <button className="tiny" title="Close book" onClick={() => set({ book: null })}><X size={16} /></button></header>
      <div className="leaf" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); go(at.page + (e.clientX - r.left < r.width * 0.3 ? -1 : 1)); }}>
        <img key={at.page} src={leaf(at.set_num, at.id, at.page)} alt={`Page ${at.page}`} />
        {at.page < book.pages && <img src={leaf(at.set_num, at.id, at.page + 1)} alt="" style={{ visibility: "hidden" }} />}
      </div>
      {book.contents.length > 0 && <div className="plans">{book.contents.map((c) => <button key={c.name} className={cx(now === c && "on")} onClick={() => go(c.page)}>{c.name}</button>)}</div>}
    </div>
  );
}
