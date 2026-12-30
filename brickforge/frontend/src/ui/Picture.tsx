import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { picture } from "../lib/pictures";
import type { Ghost, Item } from "../lib/types";
import { useStudio } from "../lib/store";
import { cx } from "./bits";

/** A picture that is taken when it comes into view. Until then its place breathes softly. */
export function Picture({ id, make, img, w = 480, h = 330, className }: { id: string; make?: () => Ghost[] | Promise<Ghost[]>; img?: string | null; w?: number; h?: number; className?: string }) {
  const box = useRef<HTMLSpanElement>(null), [src, setSrc] = useState(img ?? ""), [gone, setGone] = useState(false), ready = useStudio((s) => s.looks.size > 0);
  useEffect(() => {
    setSrc(img ?? ""); setGone(false);
    if (img || !make || !ready || !box.current) return;
    let on = true;
    const eye = new IntersectionObserver((seen) => { if (!seen.some((x) => x.isIntersecting)) return; eye.disconnect(); void picture(id, make, w, h).then((u) => on && setSrc(u)).catch(() => on && setGone(true)); }, { rootMargin: "160px" });
    eye.observe(box.current);
    return () => { on = false; eye.disconnect(); };
  }, [id, img, ready]);
  return <span ref={box} className={cx("picture", className, src.startsWith("http") && "photo", !src && !gone && "wait")}>{src && !gone && <img src={src} alt="" loading="lazy" decoding="async" draggable={false} referrerPolicy="no-referrer" onError={() => setGone(true)} />}</span>;
}
/** The build itself; a kit that still lies sorted on the table is shown as on its box. */
export const BuildPicture = ({ id, rev, box }: { id: string; rev: string; box?: string | null }) => <Picture id={`build/${id}/${rev}`} img={box} make={async () => (await api.scene(id)).bricks} />;
export const ModelPicture = ({ item, img }: { item: Item; img?: string | null }) => <Picture id={`model/${item.kind}/${item.set_num ?? ""}/${item.id ?? ""}`} img={img} make={async () => (await api.objectShape([item])).bricks} />;
export const BrickPicture = ({ ldraw, color, size = 46 }: { ldraw: string; color: number; size?: number }) => { const l = useStudio((s) => s.looks.get(color)); return <span className="brickpic" style={{ width: size, height: size }} title={l?.name}><Picture id={`brick/${ldraw}/${color}`} w={144} h={144} make={() => [{ ldraw, color, m: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] }]} /></span>; };
