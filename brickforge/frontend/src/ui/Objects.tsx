import { Blocks, Layers, Package, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { carryObject, get, loadProjects, newScene, set, toast, useStudio } from "../lib/store";
import type { Item, ObjectList } from "../lib/types";
import { TRAVEL } from "../lib/where";
import { BuildPicture, ModelPicture, Picture } from "./Picture";
import { cx, lift } from "./bits";

function Thing({ title, pieces, img, items, wide, rev, box, onPick }: { title: string; pieces?: number; img?: string; items: Item[]; wide?: boolean; rev?: string; box?: string | null; onPick?: (item: Item, title: string) => void }) {
  const start = () => (onPick ? onPick(items[0], title) : void carryObject(items, title));
  return (
    <button
      className={cx("thing", wide && "wide")}
      title={onPick ? `Tap to place ${title}` : `Drop ${title} into the scene`}
      onPointerDown={onPick ? undefined : (e) => lift(start, e)}
      onClick={onPick ? start : undefined}
      onKeyDown={(e) => { if (e.key === "Enter") start(); }}
    >
      {rev ? <BuildPicture id={items[0].id!} rev={rev} box={box} /> : items[0].kind === "bricks" && !img ? <Picture id="" className="loose" /> : <ModelPicture item={items[0]} img={img} />}<span>{title}{pieces !== undefined && <small>{pieces} bricks</small>}</span>
    </button>
  );
}

/** Whole models to put into the scene, all at once or brick by brick. */
export function Objects({ onPick }: { onPick?: (item: Item, title: string) => void } = {}) {
  const shelf = useStudio((s) => s.shelf), now = useStudio((s) => s.scene?.project.project_id), apart = useStudio((s) => s.apart), [all, setAll] = useState<ObjectList | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { void api.objects().then(setAll).catch((e) => toast(e.message, true)); }, [shelf]);
  const fresh = async () => { setBusy(true); try { await newScene(); await loadProjects(); } catch (e) { toast((e as Error).message, true); } finally { setBusy(false); } };
  const builds = onPick ? all?.builds : all?.builds.filter((b) => b.project_id !== now);
  return (
    <div className="objects">
      {!onPick && (
        <>
          <div className="seg" role="group" aria-label="How it is dropped">
            <button className={cx(!apart && "on")} aria-pressed={!apart} onClick={() => set({ apart: false })}><Package size={13} />Assembled</button>
            <button className={cx(apart && "on")} aria-pressed={apart} onClick={() => set({ apart: true })}><Layers size={13} />Piece by piece</button>
          </div>
          <button className="addbag" disabled={busy} onClick={() => void fresh()}>{busy ? <i className="spin" /> : <Plus size={13} />}New empty scene</button>
        </>
      )}
      {all?.sets.map((s) => (
        <section key={s.set_num}>
          <h4>{s.name}{!TRAVEL && <small>{s.set_num === "BUCKET" ? "new every night" : s.set_num}</small>}</h4>
          {s.plans.length > 0 && <Thing wide title="The whole set" pieces={s.plans.reduce((n, p) => n + p.pieces, 0)} items={[{ kind: "set", set_num: s.set_num }]} onPick={onPick} />}
          <div className="things">
            {s.plans.map((p) => <Thing key={p.id} title={p.title} pieces={p.pieces} items={[{ kind: "plan", set_num: s.set_num, id: p.id }]} onPick={onPick} />)}
            {s.models.map((m) => <Thing key={m.id} title={m.title} pieces={m.pieces} img={m.img} items={[{ kind: "official", set_num: s.set_num, id: m.id }]} onPick={onPick} />)}
            {!TRAVEL && <Thing title="All loose bricks" pieces={s.pieces} img={s.img ?? undefined} items={[{ kind: "bricks", set_num: s.set_num }]} onPick={onPick} />}
          </div>
        </section>
      ))}
      {!!builds?.length && (
        <section>
          <h4><Blocks size={13} />My builds</h4>
          <div className="things">{builds.map((b) => <Thing key={b.project_id} title={b.name} pieces={b.pieces} rev={b.head_rev} box={b.box} items={[{ kind: "build", id: b.project_id }]} onPick={onPick} />)}</div>
        </section>
      )}
      {all && !all.sets.length && !all.builds.length && !get().free && <p className="empty">Add a set to fill this.</p>}
    </div>
  );
}
