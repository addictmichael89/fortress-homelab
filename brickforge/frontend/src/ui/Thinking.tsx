import { useEffect, useRef, useState } from "react";
import { silly } from "../lib/silly";
import { useStudio } from "../lib/store";
import { cx } from "./bits";

/** A new silly line every few seconds, for as long as it is on the screen. */
export function useSilly(on = true) {
  const [s, setS] = useState(silly);
  useEffect(() => { if (!on) return; const t = setInterval(() => setS(silly()), 4600); return () => clearInterval(t); }, [on]);
  return s;
}
/** Always a brick, and every next one in the next colour. */
const paint = (n: number) => `paint${n % 7}`;
interface Bit { key: number; text: string }
let bits = 0;
const bit = (text: string): Bit => ({ key: ++bits, text });
/** The corner of the screen while it works: at most three little bricks. A new one drops on top, the lowest falls out. */
export function Corner({ open }: { open: () => void }) {
  const steps = useStudio((s) => s.steps), [pile, setPile] = useState<Bit[]>(() => [bit(silly())]), seen = useRef(steps.length);
  useEffect(() => { if (steps.length < seen.current) seen.current = 0; const fresh = steps.slice(seen.current).slice(-3).map((s) => bit(s.text)); seen.current = steps.length; if (fresh.length) setPile((p) => [...p, ...fresh].slice(-3)); }, [steps.length]);
  useEffect(() => { const t = setInterval(() => setPile((p) => [...p, bit(silly())].slice(-3)), 5200); return () => clearInterval(t); }, []);
  return <button className="corner" aria-label="What the builder is doing" onClick={open}>{[...pile].reverse().map((b) => <span key={b.key} className={cx("thought", paint(b.key))}><i className="nubs" /><span>{b.text}</span></span>)}</button>;
}
/** What the model really thinks and does, every thought a brick that lands on the pile, with something silly on top. */
export function Thinking() {
  const steps = useStudio((s) => s.steps), line = useSilly(), some = steps.slice(-7), from = steps.length - some.length;
  return (
    <div className={"thinking"}>
      <p key={line}><span className="bricks"><i /><i /><i /></span>{line}</p>
      {some.length > 0 && <div className="pile">{some.map((s, k) => <span key={from + k} className={cx("thought", paint(from + k))}><i className="nubs" />{s.text}</span>)}</div>}
    </div>
  );
}
