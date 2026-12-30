// The Kits page has two uses: more things for the scene that is open, or a new build of its own.
import { Check, Layers, Package } from "lucide-react";
import { cx } from "./bits";

export function AddOrAlone({ add, onAdd }: { add: boolean; onAdd: (add: boolean) => void }) {
  return (
    <div className="seg addseg" role="group" aria-label="What a tap does">
      <button className={cx(add && "on")} aria-pressed={add} onClick={() => onAdd(true)}><Layers size={16} />Add to my scene</button>
      <button className={cx(!add && "on")} aria-pressed={!add} onClick={() => onAdd(false)}><Package size={16} />Open alone</button>
    </div>
  );
}
/** What went in so far, and the way back to look at it. */
export function Added({ names, busy, done }: { names: string[]; busy: boolean; done: () => void }) {
  if (!names.length && !busy) return null;
  return <div className="added" role="status"><span>{busy ? <><i className="spin" /> Putting it in</> : <><b>{names.length} added</b><small>{names.slice(-3).reverse().join(", ")}</small></>}</span><button className="btn go" disabled={busy} onClick={done}><Check size={17} />See my scene</button></div>;
}
