export type Flag = "ok" | "collision" | "floating" | "unstable" | "high_stress" | "unknown";
export type Role = "core_structural" | "joint" | "shell" | "detail";
export type ViewMode = "pbr" | "core" | "stress" | "cycles";
export type StageName = "dark_tech" | "oak_desk" | "xray";

export interface Brick {
  id: string; part: string; ldraw: string; color: number; m: number[]; submodel: string; role: Role; step: number;
  lot: number | null; set: string | null; bin: string | null; stress: number; flag: Flag; seed: number; name: string; with_figure?: boolean;
}
export interface Look { id: number; name: string; hex: string; alpha: number; finish: string; trans: boolean; glow: number; linear: [number, number, number]; ldraw: number }
export interface Physics {
  state: "ok" | "trouble" | "checking"; max_stress?: number; collisions?: { a: string; b: string; depth?: number }[]; floating?: string[][]; unstable?: string[];
  hot?: { a: string; b: string; load: number }[]; joints?: number; grams?: number; ms?: number;
}
export interface Scene {
  project: { project_id: string; name: string; status: "draft" | "built_digital" | "built_physical"; primary_set: string | null; head_rev: string };
  rev: string; parent: string | null; redo: string | null; summary: string; author: string; bricks: Brick[];
  count: { pieces: number; from_anchor: number; borrowed: number; missing: number }; physics: Physics; free: number;
}
export interface ProjectRow { project_id: string; name: string; status: string; primary_set: string | null; pieces: number; physics_ok: number | null; revisions: number; head_rev: string; box?: string | null }
export interface Lot { lot_id: number; set_num: string; bin_label: string; part_id: string; ldraw_id: string; color_id: number; qty_free: number; qty_total: number; name: string; category: string | null; sets?: number }
export interface OwnedSet { set_num: string; name: string; theme?: string; bin_label: string; is_sample: number; free: number; pieces: number; has_model: boolean; year?: number; img_url?: string }
export interface Kit { id: string; set_num: string | null; title: string; theme: string; year: number; pieces: number; img: string | null; source: string; author: string; licence: string; shaky?: boolean; missing?: number; link: string; owned: boolean }
export interface CatSet { set_num: string; name: string; year: number; num_parts: number; theme: string | null; img_url: string | null; has_model: boolean; owned: boolean; is_sample?: number }
export interface Idea { set_num: string; name: string; theme: string; pieces: number; have: number; exact: number; share: number; borrowed_from: Record<string, number>; lacks: Record<string, number> }
export interface Placed { id: string; ldraw: string; part: string; color: number; m: number[]; submodel: string; role: Role; step: number; lot: number | null }
export interface Proposal {
  id: string; prompt: string; plan: string; script: string; rounds: number; added: Placed[]; removed: string[]; moved: Placed[]; swapped: Placed[];
  critic: { good: boolean; says: string; fix: string } | null; load_before: number; load_after: number;
  picks: { ldraw: string; name: string; color: number; set: string; bin: string; qty: number; borrowed: boolean }[];
}
export interface ChatStep { kind: string; text: string }
export interface ChatLine { id: number; at: number; role: "you" | "ai"; text: string; steps?: ChatStep[]; bad?: boolean; proposal?: string | null; link?: string | null; pid?: string; before?: string; after?: string }
export type Reach = "set" | "all" | "any";
export type Op =
  | { op: "add"; lot_id: number; pos: number[]; rot: number[]; role?: Role; submodel?: string; step?: number; must_join?: boolean }
  | { op: "remove"; id: string }
  | { op: "move"; id: string; pos?: number[]; rot?: number[] }
  | { op: "swap"; id: string; lot_id: number }
  | { op: "set"; id: string; submodel?: string; role?: Role; step?: number };
export interface Joint { id: string; kind: "wheel" | "rotor" | "hinge" | "turn"; name: string; at: number[]; axis: number[]; bricks: string[]; low: number; high: number; parent: string | null }
export interface Track { joint: string; turns: number; keys: { t: number; deg: number }[] }
export interface Clip { seconds: number; orbit: number; tracks: Track[] }
export interface Book { id: string; title: string; bonus: boolean; pages: number; contents: { name: string; page: number }[] }
export interface BookSet { set_num: string; name: string; books: Book[]; plans: Plan[] }
export interface Plan { id: string; title: string; book: string; page: number; pieces: number }
export interface Item { kind: "plan" | "set" | "build" | "official" | "bricks" | "kit"; set_num?: string; id?: string }
export interface ObjectList { sets: { set_num: string; name: string; img: string | null; pieces: number; plans: Plan[]; models: { id: string; title: string; pieces?: number; img?: string }[] }[]; builds: { project_id: string; name: string; pieces: number; head_rev: string; box?: string | null }[] }
export interface Ghost { ldraw: string; color: number; m: number[] }
export interface Prop { kind: string; x: number; z: number; color: number | null }
export interface GroundMap { w: number; d: number; cells: number[]; smooth: number[]; props: Prop[] }
export interface GroundPart { part: string; color: number; name: string; need: number; own: number }
export type Ground = { ground: null } | { ground: GroundMap; bricks: (Brick & { layer: "top" | "carrier" | "prop" })[]; parts: GroundPart[]; need: number; own: number; at: [number, number, number] };
export interface GroundKit { colors: number[]; props: Record<string, { size: number; part: string }>; low: number; high: number }
export interface Brush { tool: "paint" | "fill" | "plant" | "clear"; color: number; size: number; smooth: boolean; prop: string }
/** A place in a picture: its middle and half its width, as parts of the picture's width and height. */
export interface Spot { x: number; y: number; r: number }

export type TurnDeg = 0 | 90 | 180 | 270;
export interface CityThing { id: string; item: Item; x: number; z: number; turn: TurnDeg }
export interface CityRow { id: string; name: string; things: number; updated: string }
export interface City { id: string; name: string; rev: number; size: number; things: CityThing[]; roads: [number, number][] }
