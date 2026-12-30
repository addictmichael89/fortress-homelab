import { Blocks, BookOpen, Box, ChevronLeft, ChevronRight, X } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { api } from "../lib/api";
import type { Book, Kit } from "../lib/types";
import { cx } from "./bits";
import { Picture } from "./Picture";

type Side = "box" | "model" | "book";
/** One kit, looked at before it is taken: its box, how it looks in bricks, and its book to leaf through. */
export function KitLook({ kit, close, children }: { kit: Kit; close: () => void; children: ReactNode }) {
  const own = kit.id.startsWith("kit:"), [side, setSide] = useState<Side>(kit.set_num ? "box" : "model"), [got, setGot] = useState<{ set_num: string; box: boolean; books: Book[] } | null>(null), [none, setNone] = useState("");
  const [book, setBook] = useState<Book | null>(null), [page, setPage] = useState(1), [busy, setBusy] = useState("");
  useEffect(() => { if (!kit.set_num) return; let on = true; void api.look(kit.set_num).then((g) => on && setGot(g)).catch((e) => on && setNone((e as Error).message)); return () => { on = false; }; }, [kit.set_num]);
  const open = async (b: Book) => { setSide("book"); setBusy(b.id); try { setBook(await api.openBook(got!.set_num, b.id)); setPage(1); } catch (e) { setNone((e as Error).message); } finally { setBusy(""); } };
  const leaf = (n: number) => `/api/books/${got!.set_num}/${book!.id}/${n}.jpg`, turn = (by: number) => setPage((n) => Math.min(book!.pages, Math.max(1, n + by)));
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); } else if (book && side === "book" && e.key === "ArrowRight") turn(1); else if (book && side === "book" && e.key === "ArrowLeft") turn(-1); }; addEventListener("keydown", k, true); return () => removeEventListener("keydown", k, true); });
  const tabs: [Side, string, typeof Box, boolean][] = [["box", "Box", Box, !!kit.set_num], ["model", "3D model", Blocks, own], ["book", "Manual", BookOpen, !!got?.books.length]];
  return (
    <div className="kitlook" role="dialog" aria-modal="true" aria-label={kit.title} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="inner">
        <header><h3>{kit.title}</h3><button className="round" aria-label="Back to the list" onClick={close}><X size={18} /></button></header>
        <nav>{tabs.filter((t) => t[3]).map(([id, name, I]) => <button key={id} className={cx(side === id && "on")} onClick={() => (id === "book" && !book ? void open(got!.books[0]) : setSide(id))}><I size={16} />{name}</button>)}</nav>
        <div className="view">
          {side === "box" && (got?.box ? <img src={`/api/books/${got.set_num}/box.webp`} alt={`The box of ${kit.title}`} /> : got || none || !kit.set_num ? (kit.img ? <img src={kit.img} alt={kit.title} referrerPolicy="no-referrer" /> : <p className="empty">There is no picture of this one.</p>) : <i className="spin" />)}
          {side === "model" && <Picture id={kit.id.replace(":", "/")} make={async () => (await api.kitBricks(kit.id)).bricks} w={960} h={660} />}
          {side === "book" && (busy || !book ? <p className="empty"><i className="spin" />{none || "Getting the book from LEGO"}</p> : <><img key={page} src={leaf(page)} alt={`Page ${page}`} />{page < book.pages && <link rel="prefetch" href={leaf(page + 1)} />}
            <button className="round back" aria-label="Page back" disabled={page === 1} onClick={() => turn(-1)}><ChevronLeft size={20} /></button><button className="round next" aria-label="Next page" disabled={page === book.pages} onClick={() => turn(1)}><ChevronRight size={20} /></button><span className="mono">{page}/{book.pages}</span></>)}
        </div>
        {side === "book" && got && got.books.length > 1 && <div className="plans">{got.books.map((b) => <button key={b.id} className={cx(book?.id === b.id && "on")} onClick={() => void open(b)}>{b.title}</button>)}</div>}
        <p className="facts">{[kit.set_num, kit.year || null, `${kit.pieces.toLocaleString()} pieces`, kit.theme, !!kit.missing && `${kit.missing} without a shape yet`, kit.shaky && "some bricks float"].filter(Boolean).join(" · ")}{kit.set_num && got && !got.books.length && " · LEGO has no manual online for this one"}</p>
        <div className="models">{children}</div>
      </div>
    </div>
  );
}
