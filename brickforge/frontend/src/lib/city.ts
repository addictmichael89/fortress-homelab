// City mode store: holds the active city, undo history, and debounced auto-save with 409 recovery.
import { create } from "zustand";
import { ApiError, api } from "./api";
import { leaveHand, useHand } from "./hand";
import { cancelCarry, get, set as setStudio, toast, view } from "./store";
import type { City, CityRow, CityThing, Item, TurnDeg } from "./types";
import { cityOverlaps, ensureCityItem, getCachedCityItem } from "../viewport/city";

export interface CityPlacing {
  item: Item;
  title: string;
  turn: TurnDeg;
}

interface Snapshot {
  size: number;
  things: CityThing[];
  roads: [number, number][];
}

interface CityState {
  on: boolean;
  city: City | null;
  cities: CityRow[];
  picked: string | null;
  placing: CityPlacing | null;
  moving: string | null;
  roadMode: boolean;
  panelOpen: boolean;
  canUndo: boolean;
  saving: boolean;
}

export const useCity = create<CityState>(() => ({
  on: false,
  city: null,
  cities: [],
  picked: null,
  placing: null,
  moving: null,
  roadMode: false,
  panelOpen: false,
  canUndo: false,
  saving: false,
}));

const MAX_THINGS = 400;
const SAVE_DELAY_MS = 500;

let undoStack: Snapshot[] = [];
let saveTimer: number | null = null;
let dirty = false;
let savingInFlight = false;
let saveWaiters: (() => void)[] = [];
let playLeaveHook: (() => void) | null = null;

export function registerCityPlayLeave(fn: () => void) {
  playLeaveHook = fn;
}

function normTurn(turn = 0): TurnDeg {
  const n = ((Math.round(turn / 90) * 90) % 360 + 360) % 360;
  return (n === 90 || n === 180 || n === 270 ? n : 0) as TurnDeg;
}

function pushUndo(c: City) {
  undoStack.push({
    size: c.size,
    things: c.things.map((t) => ({ ...t })),
    roads: c.roads.map(([col, row]) => [col, row]),
  });
  if (undoStack.length > 60) undoStack.shift();
}

function notifyWaiters() {
  if (!dirty && !savingInFlight && saveTimer === null) {
    const list = saveWaiters;
    saveWaiters = [];
    for (const w of list) w();
  }
}

async function flushSave(): Promise<void> {
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!dirty) {
    if (!savingInFlight) notifyWaiters();
    return;
  }
  if (savingInFlight) return;
  const current = useCity.getState().city;
  if (!current || !useCity.getState().on) {
    dirty = false;
    notifyWaiters();
    return;
  }

  dirty = false;
  savingInFlight = true;
  useCity.setState({ saving: true });
  const sentId = current.id;
  const payload = {
    rev: current.rev,
    name: current.name,
    size: current.size,
    things: current.things,
    roads: current.roads,
  };

  try {
    const saved = await api.saveCity(sentId, payload);
    const latestState = useCity.getState();
    if (latestState.on && latestState.city?.id === sentId) {
      useCity.setState({
        city: { ...latestState.city, rev: saved.rev },
      });
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      dirty = false;
      undoStack = [];
      try {
        const newest = await api.city(sentId);
        if (useCity.getState().on && useCity.getState().city?.id === sentId) {
          useCity.setState({
            city: newest,
            picked: newest.things.some((t) => t.id === useCity.getState().picked) ? useCity.getState().picked : null,
            moving: null,
            canUndo: false,
          });
          await syncViewport(newest);
        }
      } catch {
        // Ignore secondary fetch error
      }
      toast("City changed elsewhere; loaded the newest version.", true);
    } else {
      toast(e instanceof Error ? e.message : String(e), true);
    }
  } finally {
    savingInFlight = false;
    useCity.setState({ saving: false });
    if (dirty && useCity.getState().on) {
      void flushSave();
    } else {
      notifyWaiters();
    }
  }
}

function waitForSave(): Promise<void> {
  if (!dirty && !savingInFlight && saveTimer === null) return Promise.resolve();
  return new Promise((resolve) => {
    saveWaiters.push(resolve);
    void flushSave();
  });
}

function scheduleSave() {
  dirty = true;
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    saveTimer = null;
    void flushSave();
  }, SAVE_DELAY_MS);
}

async function syncViewport(c: City) {
  const { picked, hoverId } = { picked: useCity.getState().picked, hoverId: null };
  await view.it?.syncCity(c, picked, hoverId);
}

function commitCity(next: City) {
  useCity.setState({ city: next, canUndo: undoStack.length > 0 });
  scheduleSave();
  void syncViewport(next);
}

export async function loadCities(): Promise<CityRow[]> {
  const list = await api.cities();
  useCity.setState({ cities: list });
  return list;
}

export async function openCity(id?: string): Promise<void> {
  playLeaveHook?.();
  if (useHand.getState().on) leaveHand();
  if (get().carrying) cancelCarry();
  setStudio({ menu: false, menuPage: null, dialog: null, picked: new Set(), gizmo: false, left: false, right: false, brush: null });

  let targetId = id;
  if (!targetId) {
    const list = await loadCities();
    if (list.length > 0) {
      targetId = list[0].id;
    } else {
      const created = await api.createCity("My city");
      targetId = created.id;
      await loadCities();
    }
  }

  const city = await api.city(targetId);
  undoStack = [];
  dirty = false;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }

  // Preload distinct items once before rendering
  const seen = new Set<string>();
  await Promise.all(
    city.things.map((t) => {
      const k = JSON.stringify([t.item.kind, t.item.set_num ?? "", t.item.id ?? ""]);
      if (seen.has(k)) return Promise.resolve();
      seen.add(k);
      return ensureCityItem(t.item).catch(() => null);
    }),
  );

  useCity.setState({
    on: true,
    city,
    picked: null,
    placing: null,
    moving: null,
    roadMode: false,
    panelOpen: false,
    canUndo: false,
    saving: false,
  });

  await view.it?.enterCity(city);
}

export async function createAndOpenCity(name = "My city"): Promise<void> {
  const clean = name.trim() || "My city";
  const created = await api.createCity(clean);
  await loadCities();
  await openCity(created.id);
}

export async function deleteCity(id: string): Promise<void> {
  if (useCity.getState().city?.id === id) {
    await closeCity();
  }
  await api.deleteCity(id);
  await loadCities();
}

export async function closeCity(): Promise<void> {
  if (!useCity.getState().on) return;
  playLeaveHook?.();
  await waitForSave();
  undoStack = [];
  dirty = false;
  if (saveTimer !== null) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  useCity.setState({
    on: false,
    city: null,
    picked: null,
    placing: null,
    moving: null,
    roadMode: false,
    panelOpen: false,
    canUndo: false,
    saving: false,
  });
  view.it?.leaveCity();
}

export async function place(item: Item, x: number, z: number, turn = 0): Promise<CityThing | null> {
  const s0 = useCity.getState();
  if (!s0.on || !s0.city) return null;

  await ensureCityItem(item);
  const s = useCity.getState();
  const c = s.city;
  if (!s.on || !c) return null;

  if (c.things.length >= MAX_THINGS) {
    toast(`A city can hold at most ${MAX_THINGS} things.`, true);
    return null;
  }

  const nx = Math.round(x);
  const nz = Math.round(z);
  const nt = normTurn(turn);

  if (cityOverlaps(item, nx, nz, nt, c.things, c.size)) {
    return null;
  }

  const thing: CityThing = {
    id: `t_${Math.random().toString(36).slice(2, 9)}${Date.now().toString(36).slice(-3)}`,
    item: { ...item },
    x: nx,
    z: nz,
    turn: nt,
  };

  pushUndo(c);
  const next: City = { ...c, things: [...c.things, thing] };
  useCity.setState({ placing: null, picked: thing.id });
  commitCity(next);
  return thing;
}

export async function move(id: string, x: number, z: number): Promise<boolean> {
  const s0 = useCity.getState();
  const c0 = s0.city;
  if (!s0.on || !c0) return false;
  const existing = c0.things.find((t) => t.id === id);
  if (!existing) return false;

  if (!getCachedCityItem(existing.item)) {
    await ensureCityItem(existing.item);
  }
  const s = useCity.getState();
  const c = s.city;
  if (!s.on || !c) return false;
  const t = c.things.find((q) => q.id === id);
  if (!t) return false;

  const nx = Math.round(x);
  const nz = Math.round(z);
  if (cityOverlaps(t.item, nx, nz, t.turn, c.things, c.size, id)) {
    return false;
  }

  pushUndo(c);
  const next: City = {
    ...c,
    things: c.things.map((q) => (q.id === id ? { ...q, x: nx, z: nz } : q)),
  };
  useCity.setState({ moving: null });
  commitCity(next);
  return true;
}

export function turnThing(id: string): boolean {
  const s = useCity.getState();
  const c = s.city;
  if (!s.on || !c) return false;
  const t = c.things.find((q) => q.id === id);
  if (!t) return false;

  const nt = ((t.turn + 90) % 360) as TurnDeg;
  if (getCachedCityItem(t.item) && cityOverlaps(t.item, t.x, t.z, nt, c.things, c.size, id)) {
    toast("No room to turn that there.", true);
    return false;
  }

  pushUndo(c);
  const next: City = {
    ...c,
    things: c.things.map((q) => (q.id === id ? { ...q, turn: nt } : q)),
  };
  commitCity(next);
  return true;
}

export function remove(id: string): void {
  const s = useCity.getState();
  const c = s.city;
  if (!s.on || !c) return;
  if (!c.things.some((q) => q.id === id)) return;

  pushUndo(c);
  const next: City = {
    ...c,
    things: c.things.filter((q) => q.id !== id),
  };
  useCity.setState({
    picked: s.picked === id ? null : s.picked,
    moving: s.moving === id ? null : s.moving,
  });
  commitCity(next);
}

export function road(col: number, row: number, forceOn?: boolean, skipUndo = false): boolean {
  const s = useCity.getState();
  const c = s.city;
  if (!s.on || !c) return false;
  const limit = Math.ceil(c.size / 32);
  if (col < 0 || row < 0 || col >= limit || row >= limit) return false;

  const has = c.roads.some(([a, b]) => a === col && b === row);
  const want = forceOn ?? !has;
  if (want === has) return false;

  if (!skipUndo) pushUndo(c);
  const roads: [number, number][] = want
    ? [...c.roads, [col, row]]
    : c.roads.filter(([a, b]) => a !== col || b !== row);
  commitCity({ ...c, roads });
  return true;
}

export function beginRoadStroke(): void {
  const c = useCity.getState().city;
  if (c) pushUndo(c);
}

export function undo(): boolean {
  const s = useCity.getState();
  const c = s.city;
  if (!s.on || !c || !undoStack.length) return false;
  const prev = undoStack.pop()!;
  const next: City = {
    ...c,
    size: prev.size,
    things: prev.things,
    roads: prev.roads,
  };
  useCity.setState({
    picked: prev.things.some((t) => t.id === s.picked) ? s.picked : null,
    moving: null,
    placing: null,
  });
  commitCity(next);
  return true;
}

export function pickThing(id: string | null): void {
  const s = useCity.getState();
  if (!s.on || !s.city) return;
  useCity.setState({ picked: id, moving: null });
  view.it?.highlightCity(id, null);
}

export function startPlace(item: Item, title: string, turn: TurnDeg = 0): void {
  useCity.setState({
    placing: { item, title, turn },
    moving: null,
    roadMode: false,
    picked: null,
    panelOpen: false,
  });
  void ensureCityItem(item).catch((e) => toast(e instanceof Error ? e.message : String(e), true));
}

export function cancelPlace(): void {
  useCity.setState({ placing: null });
  void view.it?.setCityGhost(null, 0, 0, 0, true);
}

export function turnPlacing(): void {
  const p = useCity.getState().placing;
  if (!p) return;
  useCity.setState({ placing: { ...p, turn: ((p.turn + 90) % 360) as TurnDeg } });
}

export function startMove(id: string): void {
  const c = useCity.getState().city;
  const t = c?.things.find((q) => q.id === id);
  if (!t) return;
  useCity.setState({ moving: id, placing: null, roadMode: false, panelOpen: false });
}

export function cancelMove(): void {
  useCity.setState({ moving: null });
  void view.it?.setCityGhost(null, 0, 0, 0, true);
}

export function toggleRoadMode(): void {
  const s = useCity.getState();
  const next = !s.roadMode;
  useCity.setState({
    roadMode: next,
    placing: next ? null : s.placing,
    moving: next ? null : s.moving,
    picked: next ? null : s.picked,
    panelOpen: false,
  });
  if (next) void view.it?.setCityGhost(null, 0, 0, 0, true);
}

export function setPanelOpen(panelOpen: boolean): void {
  useCity.setState({ panelOpen });
}
