/** What somebody wants done with the build that stands there, when that is what they mean. */
export type Asked = "build" | "apart" | "on";
const words = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]+/g) ?? [];
const FILLER = new Set("the my our a an of for me us and with in it now please again all whole entire real lego legos jeebes from scratch start over brick bricks by step piece pieces up back then slowly quickly fast and".split(" "));
/** These name whatever stands there, no matter what it is. */
const ANY = new Set("kit kits set sets model build thing one car truck ship boat plane".split(" "));
const same = (a: string, b: string) => a === b || (a.length > 3 && b.length > 3 && a.replace(/s$/, "") === b.replace(/s$/, ""));

/** Whether these words name the open build: its name, or simply "the kit". "A castle" is a new one, also when a castle stands there. */
function meant(what: string, names: string[]) {
  const want = words(what).filter((w) => !FILLER.has(w)), own = names.flatMap(words).filter((w) => !FILLER.has(w)), hits = want.filter((w) => own.some((o) => same(o, w)));
  if (/^(it|this|that|these|them|those|everything)\b/.test(what)) return want.every((w) => w === words(what)[0] || ANY.has(w) || hits.includes(w));        // "it bigger" is a change, not a build
  if (/^(an?|another|some|new|one|your)\b/.test(what)) return false;
  if (!want.every((w) => ANY.has(w) || hits.includes(w))) return false;
  return hits.some((w) => w.length > 2 || own.length === 1) || (/^(the|my|our)\b/.test(what) && want.length > 0);
}

export function asked(text: string, names: string[]): Asked | null {
  const t = text.toLowerCase().replace(/^\s*(hey|yo|ok|okay)?[ ,]*jeebes[ ,!.]*/, "").replace(/[?.!]+\s*$/, "").trim();
  if (/\b(don'?t|do not|never|stop)\b/.test(t)) return null;
  if (/\b(disassemble|dismantle|unbuild)\b/.test(t) || /\b(take|pull|break)\b.*\b(apart|to pieces)\b/.test(t) || /\blay\b.*\b(bricks|pieces|parts|out)\b/.test(t)) return /\b(and|then)\b.*\b(build|rebuild|assemble|put)\b/.test(t) ? "build" : "apart";
  if (/^(please |now )*(go on|carry on|continue|keep (going|building)|resume)\b/.test(t) || /\bfinish (it|this|that|building|the (build|kit|set|rest))\b/.test(t)) return "on";
  if (/\b(re-?assemble|assemble|rebuild)\b/.test(t) || /\bput\b.*\b(back )?together\b/.test(t)) {
    const what = t.match(/\b(?:re-?assemble|assemble|rebuild|put)\s+(?:me |us )?(.*?)(?:\s+(?:back )?together.*)?$/)?.[1] ?? "";
    return !what || meant(what, names) ? "build" : null;
  }
  const what = t.match(/\b(?:build|make)\s+(?:me |us )?(.{2,})$/);
  if (!what || (/\bmake\b/.test(what[0]) && !names.some((n) => what[1].includes(n.toLowerCase())))) return null;
  return meant(what[1], names) ? "build" : null;
}
