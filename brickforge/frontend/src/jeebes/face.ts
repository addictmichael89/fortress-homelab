// His printed face and shirts: drawn shapes that switch, the way a real print would if it could.
import * as THREE from "three";

export type Mouth = "smile" | "grin" | "flat" | "smirk" | "frown" | "o" | "a" | "e" | "m" | "wow";
export type Eyes = "open" | "wide" | "blink" | "squint" | "happy" | "wink";
export interface Face { mouth: Mouth; eyes: Eyes; brow: number; tilt: number; look: [number, number] }        // brow: how high, tilt: + is cross, - is worried
export const CALM: Face = { mouth: "smile", eyes: "open", brow: 0, tilt: 0, look: [0, 0] };

const W = 576, H = 320;                                    // 20 pixels to one LDraw unit
const INK = "#17120d";
const SHARP = 2;                                           // the canvas is this much finer than its measures
export const BEARDS = { none: "Clean", stubble: "Stubble", goatee: "Goatee", tache: "Moustache", handlebar: "Handlebar", chops: "Sideburns", beard: "Beard" } as const;
export const GLASSES = { none: "None", round: "Round", square: "Square", shades: "Shades", aviator: "Aviator", stars: "Stars", monocle: "Monocle", patch: "Eye patch" } as const;
export const MARKS = { freckles: "Freckles", lashes: "Lashes", liner: "Eyeliner", lips: "Lipstick", blush: "Blush", wrinkles: "Laugh lines", scar: "Scar", plaster: "Plaster", stripes: "War paint", mole: "Beauty spot" } as const;
export const PIERCINGS = { nose: "Nose stud", ring: "Nose ring", brow: "Eyebrow", lip: "Lip ring", labret: "Chin stud", ears: "Earrings" } as const;
export const INKS = { none: "None", anchor: "Anchor", heart: "Heart", star: "Star", bolt: "Lightning", brick: "Brick", band: "Bands", tribal: "Tribal", flames: "Flames", skull: "Skull", rose: "Rose", tear: "Tear" } as const;
export type Beard = keyof typeof BEARDS; export type Glasses = keyof typeof GLASSES; export type Mark = keyof typeof MARKS; export type Piercing = keyof typeof PIERCINGS; export type Ink = keyof typeof INKS;
/** What is printed on his face, apart from what he feels. `hair` is a colour for the screen. */
export interface Make { beard: Beard; glasses: Glasses; marks: Mark[]; pierce: Piercing[]; ink: Ink; hair: string }

/** One tattoo, in a square of 200 by 200 around the middle. */
export function tattoo(c: CanvasRenderingContext2D, ink: Ink, x: number, y: number, size: number) {
  c.save(); c.translate(x, y); c.scale(size / 200, size / 200); c.strokeStyle = c.fillStyle = "#1c2b3f"; c.lineWidth = 15; c.lineCap = c.lineJoin = "round";
  const path = (d: string, fill = "", line = true) => { const p = new Path2D(d); if (fill) { c.fillStyle = fill; c.fill(p); } if (line) c.stroke(p); };
  if (ink === "anchor") path("M0-52V84M-34-26H34M-76 22C-70 66-36 84 0 84S70 66 76 22M-92 40L-76 20L-56 38M92 40L76 20L56 38M0-52A18 18 0 1 1 .1-52");
  else if (ink === "heart") { path("M0 84C-120 4-84-84-34-76C-10-72 0-50 0-42C0-50 10-72 34-76C84-84 120 4 0 84Z", "#c81e2b"); c.lineWidth = 10; path("M-92 34Q0-8 92 26", "", true); }
  else if (ink === "star") path("M0-88L24-28L88-26L38 14L56 78L0 42L-56 78L-38 14L-88-26L-24-28Z", "#1c2b3f");
  else if (ink === "bolt") path("M26-92L-46 14H-4L-24 92L52-22H8Z", "#e8a800");
  else if (ink === "brick") { path("M-80-26H80V66H-80Z", "#c81e2b"); for (const k of [-54, 0, 54]) path(`M${k - 18}-26V-52H${k + 18}V-26`, "#c81e2b"); }
  else if (ink === "band") { c.lineWidth = 20; path("M-100-34H100M-100 34H100"); c.lineWidth = 9; path("M-100 0L-75-14L-50 14L-25-14L0 14L25-14L50 14L75-14L100 0"); }
  else if (ink === "tribal") path("M-6-94C44-60 34-24 4-6C40-6 66 14 60 52C46 30 20 26 2 40C20 56 16 84-10 96C-2 70-16 56-38 52C-20 36-22 16-44 2C-20 2-6-14-10-34C-14-56-22-70-6-94Z", "#1c2b3f", false);
  else if (ink === "flames") { path("M-88 88C-96 30-60 14-62-34C-34-14-28 8-30 26C-10-4-14-48 4-88C16-40 44-24 40 22C54 10 58-6 56-24C84 8 96 44 84 88Z", "#ee5a14"); path("M-44 88C-46 56-22 48-16 22C2 40 8 54 6 66C18 58 20 48 20 40C40 58 46 72 40 88Z", "#ffc400", false); }
  else if (ink === "skull") { path("M-66 10C-76-94 76-94 66 10C64 34 40 34 38 50V80H-38V50C-40 34-64 34-66 10Z", "#f2ede0"); c.fillStyle = "#1c2b3f"; for (const k of [-28, 28]) { c.beginPath(); c.arc(k, -4, 17, 0, 7); c.fill(); } c.lineWidth = 9; path("M-13 54V80M13 54V80M0 16V28"); }
  else if (ink === "rose") { path("M4 12C16 40 4 70-14 92M4 52C30 34 50 40 62 58C40 72 20 70 4 56", "#2c7a3b"); path("M0-84C44-88 72-54 56-18C44 12 16 22 0 20C-34 24-66-2-58-36C-52-66-28-82 0-84Z", "#c81e2b"); c.lineWidth = 9; path("M-30-34C-20-64 30-62 28-32C26-10-8-10-8-30C-6-42 10-42 10-32"); }
  else if (ink === "tear") path("M0-84C44-10 58 14 40 52C24 80-24 80-40 52C-58 14-44-10 0-84Z", "#2f86c8");
  c.restore();
}

function mouth(c: CanvasRenderingContext2D, m: Mouth) {
  const x = W / 2, y = 222;
  c.lineWidth = 9; c.strokeStyle = INK; c.lineCap = c.lineJoin = "round";
  const line = (...p: number[]) => { c.beginPath(); c.moveTo(x + p[0], y + p[1]); c.quadraticCurveTo(x + p[2], y + p[3], x + p[4], y + p[5]); c.stroke(); };
  const hole = (rx: number, top: number, low: number, teeth: boolean, tongue: boolean) => {
    c.save(); c.beginPath(); c.moveTo(x - rx, y + top); c.quadraticCurveTo(x, y + top - 5, x + rx, y + top); c.bezierCurveTo(x + rx, y + low, x + rx * 0.5, y + low + 8, x, y + low + 8); c.bezierCurveTo(x - rx * 0.5, y + low + 8, x - rx, y + low, x - rx, y + top); c.closePath();
    c.fillStyle = "#4a1010"; c.fill(); c.clip();
    if (tongue) { c.fillStyle = "#d8433f"; c.beginPath(); c.ellipse(x, y + low + 10, rx * 0.62, (low - top) * 0.42, 0, 0, 7); c.fill(); }
    if (teeth) { c.fillStyle = "#fff"; c.fillRect(x - rx, y + top - 8, rx * 2, 20); }
    c.restore(); c.stroke();
  };
  if (m === "smile") line(-44, -10, 0, 30, 44, -10);
  else if (m === "smirk") line(-28, 6, 12, 18, 46, -14);
  else if (m === "flat" || m === "m") line(-30, 2, 0, 4, 30, 2);
  else if (m === "frown") line(-36, 14, 0, -20, 36, 14);
  else if (m === "grin") hole(54, -16, 26, true, false);
  else if (m === "a") hole(38, -16, 40, true, true);
  else if (m === "e") hole(46, -12, 16, true, false);
  else if (m === "wow") hole(26, -20, 48, false, true);
  else { c.beginPath(); c.ellipse(x, y + 4, 17, 20, 0, 0, 7); c.fillStyle = "#4a1010"; c.fill(); c.stroke(); }
}
function eye(c: CanvasRenderingContext2D, side: number, f: Face, hair: string) {
  const x = W / 2 + side * 88 + f.look[0] * 12, y = 128 + f.look[1] * 10, e = f.eyes === "wink" ? (side > 0 ? "happy" : "open") : f.eyes;
  c.strokeStyle = c.fillStyle = INK; c.lineCap = "round"; c.lineWidth = 9;
  if (e === "blink") { c.beginPath(); c.moveTo(x - 20, y); c.lineTo(x + 20, y); c.stroke(); }
  else if (e === "happy") { c.beginPath(); c.arc(x, y + 10, 20, Math.PI * 1.1, Math.PI * 1.9); c.stroke(); }
  else {
    const r = e === "wide" ? 27 : 21;
    c.save();
    if (e === "squint") { c.beginPath(); c.rect(x - 40, y - 7, 80, 40); c.clip(); }
    c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
    c.fillStyle = "#fff"; c.beginPath(); c.arc(x + 7 + f.look[0] * 5, y - 7 + f.look[1] * 5, r * 0.34, 0, 7); c.fill();
    c.restore();
    if (e === "squint") { c.beginPath(); c.moveTo(x - 25, y - 7); c.lineTo(x + 25, y - 7); c.stroke(); }
  }
  c.lineWidth = 11; c.strokeStyle = hair;
  const by = y - 48 - f.brow * 16, k = side * f.tilt * 13;
  c.beginPath(); c.moveTo(x - 27, by + (side < 0 ? 5 : 0) - k); c.quadraticCurveTo(x, by - 11, x + 27, by + (side > 0 ? 5 : 0) + k); c.stroke();
}
export class FacePrint {
  readonly texture: THREE.CanvasTexture;
  private c: CanvasRenderingContext2D;
  private last = "";
  constructor() {
    const el = document.createElement("canvas"); el.width = W * SHARP; el.height = H * SHARP;
    this.c = el.getContext("2d")!;
    this.texture = new THREE.CanvasTexture(el);
    this.texture.colorSpace = THREE.SRGBColorSpace; this.texture.anisotropy = 8;
  }
  draw(f: Face, m: Make): boolean {
    const key = JSON.stringify([f, m]);
    if (key === this.last) return false;
    this.last = key;
    const c = this.c, x = W / 2, sides = [-1, 1], has = (k: Mark) => m.marks.includes(k), got = (k: Piercing) => m.pierce.includes(k);
    const steel = (px: number, py: number, r: number) => { c.fillStyle = "#6d7480"; c.beginPath(); c.arc(px, py, r + 2.5, 0, 7); c.fill(); c.fillStyle = "#e6ebf1"; c.beginPath(); c.arc(px, py, r, 0, 7); c.fill(); };
    const hoop = (px: number, py: number, r: number, from = 0, to = 6.283) => { for (const [w, k] of [[13, "#4d545f"], [7, "#eef2f6"]] as const) { c.lineWidth = w; c.strokeStyle = k; c.beginPath(); c.arc(px, py, r, from, to); c.stroke(); } };
    c.setTransform(SHARP, 0, 0, SHARP, 0, 0); c.clearRect(0, 0, W, H); c.lineCap = "round";
    c.fillStyle = m.hair;
    if (m.beard === "beard") { c.beginPath(); c.moveTo(x - 288, 60); c.lineTo(x - 232, 66); c.quadraticCurveTo(x - 176, 214, x - 66, 188); c.quadraticCurveTo(x, 168, x + 66, 188); c.quadraticCurveTo(x + 176, 214, x + 232, 66); c.lineTo(x + 288, 60); c.lineTo(x + 288, 320); c.lineTo(x - 288, 320); c.closePath(); c.fill(); }
    if (m.beard === "goatee") { c.beginPath(); c.moveTo(x - 74, 196); c.quadraticCurveTo(x, 164, x + 74, 196); c.quadraticCurveTo(x + 78, 300, x, 312); c.quadraticCurveTo(x - 78, 300, x - 74, 196); c.fill(); }
    if (m.beard === "beard" || m.beard === "goatee") { c.globalCompositeOperation = "destination-out"; c.beginPath(); c.ellipse(x, 226, m.beard === "beard" ? 62 : 56, 32, 0, 0, 7); c.fill(); c.globalCompositeOperation = "source-over"; }
    if (m.beard === "chops") for (const s of sides) { c.beginPath(); c.moveTo(x + s * 288, 20); c.lineTo(x + s * 218, 30); c.quadraticCurveTo(x + s * 214, 130, x + s * 156, 176); c.quadraticCurveTo(x + s * 150, 232, x + s * 200, 246); c.lineTo(x + s * 288, 250); c.fill(); }
    if (m.beard === "stubble") { c.globalAlpha = 0.6; for (let k = 0; k < 260; k++) { const a = (k * 2.399) % 6.283, r = Math.sqrt(k / 260), px = x + Math.cos(a) * r * 132, py = 236 + Math.sin(a) * r * 68; if (Math.hypot((px - x) / 60, (py - 222) / 26) > 1 && py > 186) c.fillRect(px, py, 4, 4); } c.globalAlpha = 1; }
    if (has("freckles")) { c.fillStyle = "#a8662c"; for (const [a, b] of [[-118, 176], [-100, 188], [-84, 174], [118, 176], [100, 188], [84, 174]]) { c.beginPath(); c.arc(x + a, b, 5, 0, 7); c.fill(); } }
    if (has("blush")) { c.fillStyle = "rgba(226,72,72,.42)"; for (const s of sides) { c.beginPath(); c.ellipse(x + s * 124, 188, 30, 20, 0, 0, 7); c.fill(); } }
    if (has("wrinkles")) { c.strokeStyle = "rgba(90,45,15,.55)"; c.lineWidth = 6; for (const s of sides) { c.beginPath(); c.moveTo(x + s * 62, 176); c.quadraticCurveTo(x + s * 86, 200, x + s * 80, 226); c.stroke(); for (const k of [-9, 9]) { c.beginPath(); c.moveTo(x + s * 126, 128 + k); c.lineTo(x + s * 146, 128 + k * 1.9); c.stroke(); } } }
    if (has("stripes")) for (const s of sides) for (const [k, col] of [[0, "#c81e2b"], [20, "#1c1c1c"]] as const) { c.strokeStyle = col; c.lineWidth = 12; c.beginPath(); c.moveTo(x + s * 80, 172 + k); c.lineTo(x + s * 146, 164 + k); c.stroke(); }
    if (m.ink !== "none") { if (m.ink === "tear") tattoo(c, "tear", x - 104, 178, 34); else tattoo(c, m.ink, x + 142, 196, 66); }
    if (has("lips")) { c.fillStyle = "#c4213c"; c.beginPath(); const y = 222, w = f.mouth === "o" || f.mouth === "wow" ? 38 : 62, d = "awegring".includes(f.mouth) && f.mouth !== "e" ? 48 : 30; c.moveTo(x - w, y - 8); c.quadraticCurveTo(x - 20, y - 36, x, y - 24); c.quadraticCurveTo(x + 20, y - 36, x + w, y - 8); c.quadraticCurveTo(x, y + d + 20, x - w, y - 8); c.fill(); }
    mouth(c, f.mouth);
    c.fillStyle = m.hair;
    if (m.beard === "tache") { c.beginPath(); c.moveTo(x, 188); c.bezierCurveTo(x + 40, 168, x + 74, 190, x + 88, 214); c.bezierCurveTo(x + 50, 212, x + 20, 212, x, 202); c.bezierCurveTo(x - 20, 212, x - 50, 212, x - 88, 214); c.bezierCurveTo(x - 74, 190, x - 40, 168, x, 188); c.fill(); }
    if (m.beard === "handlebar") for (const s of sides) { c.beginPath(); c.moveTo(x, 182); c.bezierCurveTo(x + s * 34, 170, x + s * 70, 204, x + s * 96, 194); c.bezierCurveTo(x + s * 120, 186, x + s * 112, 160, x + s * 94, 168); c.bezierCurveTo(x + s * 134, 144, x + s * 144, 210, x + s * 96, 216); c.bezierCurveTo(x + s * 60, 222, x + s * 26, 206, x, 204); c.fill(); }
    const dark = m.glasses === "shades" || m.glasses === "aviator" || m.glasses === "stars";
    if (has("liner") && !dark) { c.strokeStyle = INK; c.lineWidth = 8; for (const s of sides) { c.beginPath(); c.moveTo(x + s * 58, 116); c.quadraticCurveTo(x + s * 88, 86, x + s * 126, 104); c.stroke(); } }
    if (!dark) for (const s of sides) if (!(m.glasses === "patch" && s > 0)) eye(c, s, f, m.hair);
    if (has("lashes") && !dark) { c.strokeStyle = INK; c.lineWidth = 6; for (const s of sides) for (const [a, b, d, e] of [[106, 112, 126, 98], [110, 122, 134, 114], [98, 106, 112, 86]]) { c.beginPath(); c.moveTo(x + s * a, b); c.lineTo(x + s * d, e); c.stroke(); } }
    if (has("scar")) { c.strokeStyle = "#8c3b2a"; c.lineWidth = 7; c.beginPath(); c.moveTo(x - 118, 62); c.lineTo(x - 98, 176); c.stroke(); c.lineWidth = 5; for (const k of [160, 172]) { c.beginPath(); c.moveTo(x - 112, k); c.lineTo(x - 88, k - 5); c.stroke(); } }
    if (has("mole")) { c.fillStyle = INK; c.beginPath(); c.arc(x + 72, 200, 6, 0, 7); c.fill(); }
    if (has("plaster")) { c.save(); c.translate(x + 112, 182); c.rotate(-0.35); c.fillStyle = "#f0c9a0"; c.strokeStyle = "#a87848"; c.lineWidth = 3; c.beginPath(); c.roundRect(-36, -12, 72, 24, 11); c.fill(); c.stroke(); c.fillStyle = "#fff4e2"; c.fillRect(-13, -10, 26, 20); c.restore(); }
    if (m.glasses === "shades") {
      c.fillStyle = INK; for (const s of sides) { c.beginPath(); c.roundRect(x + s * 88 - 62, 94, 124, 70, 22); c.fill(); } c.fillRect(x - 40, 104, 80, 14); c.fillRect(0, 106, x - 140, 12); c.fillRect(x + 140, 106, W, 12);
    } else if (m.glasses === "aviator") {
      for (const s of sides) { const g = c.createLinearGradient(0, 88, 0, 178); g.addColorStop(0, "#4a2c10"); g.addColorStop(1, "#d99a3c"); c.fillStyle = g; c.strokeStyle = "#5f4708"; c.lineWidth = 8; c.beginPath(); c.moveTo(x + s * 30, 94); c.lineTo(x + s * 146, 94); c.bezierCurveTo(x + s * 152, 150, x + s * 110, 184, x + s * 78, 172); c.bezierCurveTo(x + s * 44, 160, x + s * 28, 130, x + s * 30, 94); c.fill(); c.stroke(); }
      c.beginPath(); c.moveTo(x - 30, 96); c.lineTo(x + 30, 96); c.stroke();
    } else if (m.glasses === "stars") {
      for (const s of sides) { c.fillStyle = "#ff3f8e"; c.strokeStyle = "#a80f52"; c.lineWidth = 7; c.beginPath(); for (let k = 0; k < 10; k++) { const r = k % 2 ? 34 : 70, a = -Math.PI / 2 + (k * Math.PI) / 5; c.lineTo(x + s * 90 + Math.cos(a) * r, 134 + Math.sin(a) * r); } c.closePath(); c.fill(); c.stroke(); } c.beginPath(); c.moveTo(x - 32, 118); c.lineTo(x + 32, 118); c.stroke();
    } else if (m.glasses === "round" || m.glasses === "square") {
      c.strokeStyle = INK; c.lineWidth = 9; c.fillStyle = "rgba(255,255,255,.14)"; for (const s of sides) { c.beginPath(); if (m.glasses === "round") c.arc(x + s * 88, 128, 48, 0, 7); else c.roundRect(x + s * 88 - 56, 88, 112, 78, 14); c.fill(); c.stroke(); c.beginPath(); c.moveTo(x + s * (m.glasses === "round" ? 136 : 144), 116); c.lineTo(x + s * 288, 106); c.stroke(); }
      c.beginPath(); c.moveTo(x - 38, 120); c.quadraticCurveTo(x, 106, x + 38, 120); c.stroke();
    } else if (m.glasses === "monocle") { c.strokeStyle = "#6b4f08"; c.lineWidth = 10; c.beginPath(); c.arc(x + 88, 128, 48, 0, 7); c.stroke(); c.lineWidth = 4; c.beginPath(); c.moveTo(x + 132, 146); c.quadraticCurveTo(x + 180, 220, x + 168, 320); c.stroke(); }
    else if (m.glasses === "patch") { c.fillStyle = INK; c.beginPath(); c.moveTo(x + 40, 96); c.lineTo(x + 138, 92); c.quadraticCurveTo(x + 142, 172, x + 92, 178); c.quadraticCurveTo(x + 42, 168, x + 40, 96); c.fill(); c.strokeStyle = INK; c.lineWidth = 11; c.beginPath(); c.moveTo(0, 26); c.lineTo(x + 60, 98); c.lineTo(W, 82); c.stroke(); }
    if (dark && m.glasses !== "stars") { c.strokeStyle = "rgba(255,255,255,.75)"; c.lineWidth = 8; for (const s of sides) { c.beginPath(); c.moveTo(x + s * 88 - 34, 130); c.lineTo(x + s * 88 - 14, 110); c.stroke(); } }
    if (got("nose")) steel(x + 26, 180, 9);
    if (got("ring")) hoop(x, 178, 19, -0.4, 3.54);
    if (got("brow")) { steel(x - 122, 60, 9); steel(x - 112, 92, 9); }
    if (got("lip")) hoop(x - 34, 240, 16, -0.5, 4.2);
    if (got("labret")) steel(x, 276, 10);
    if (got("ears")) for (const s of sides) hoop(x + s * 262, 194, 21);
    this.texture.needsUpdate = true;
    return true;
  }
}

export const SHIRTS = { builder: "Builder", plain: "Plain", jeebes: "Big J", suit: "Suit", hoodie: "Hoodie", space: "Space", stripes: "Stripes", tee: "Brick tee", tank: "Tank top", flannel: "Flannel", leather: "Leather", rock: "Rock tee", hawaii: "Hawaii", dungarees: "Dungarees", armour: "Knight", bare: "Bare chest" } as const;
export type Shirt = keyof typeof SHIRTS;
/** The print on the chest. It has the shape of the torso: 30 units wide at the neck, 38 at the waist. */
export function shirtPrint(kind: Shirt, ink: Ink = "none", skin = "#f2cd37"): THREE.CanvasTexture {
  const el = document.createElement("canvas"); el.width = 760; el.height = 640;
  const c = el.getContext("2d")!, x = 190; c.scale(2, 2);
  const poly = (color: string, ...p: number[]) => { c.fillStyle = color; c.beginPath(); for (let k = 0; k < p.length; k += 2) c.lineTo(p[k], p[k + 1]); c.closePath(); c.fill(); };
  const line = (color: string, w: number, ...p: number[]) => { c.strokeStyle = color; c.lineWidth = w; c.lineJoin = c.lineCap = "round"; c.beginPath(); for (let k = 0; k < p.length; k += 2) c.lineTo(p[k], p[k + 1]); c.stroke(); };
  const disc = (color: string, a: number, b: number, r: number) => { c.fillStyle = color; c.beginPath(); c.arc(a, b, r, 0, 7); c.fill(); };
  if (kind === "builder") {
    poly("#f47b20", 44, 8, 128, 8, 150, 320, 8, 320); poly("#f47b20", 336, 8, 252, 8, 230, 320, 372, 320);
    for (const y of [120, 214]) { poly("#e8f0c8", 30, y, 138, y, 141, y + 26, 26, y + 26); poly("#e8f0c8", 350, y, 242, y, 239, y + 26, 354, y + 26); }
    line("#a84a08", 5, 128, 8, 150, 320); line("#a84a08", 5, 252, 8, 230, 320); poly("#ffd400", 276, 52, 322, 52, 326, 92, 278, 92); line("#17120d", 4, 286, 66, 314, 66); line("#17120d", 4, 286, 79, 306, 79);
  } else if (kind === "jeebes") {
    disc("#fff", x, 150, 92); disc("#17120d", x, 150, 82); disc("#ffcf00", x, 150, 74);
    c.fillStyle = "#17120d"; c.font = '132px "Lilita One", sans-serif'; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("J", x, 156);
  } else if (kind === "suit") {
    poly("#fff", 130, 0, 250, 0, 206, 210, 174, 210); poly("#dd0a14", 172, 22, 208, 22, 202, 56, 214, 168, 190, 200, 166, 168, 178, 56); line("#5a6068", 6, 130, 0, 176, 216, 190, 320); line("#5a6068", 6, 250, 0, 204, 216);
    line("#5a6068", 5, 120, 20, 92, 84, 132, 96, 176, 214); line("#5a6068", 5, 260, 20, 288, 84, 248, 96, 204, 214); disc("#c8ccd2", 212, 262, 8);
  } else if (kind === "hoodie") {
    line("rgba(0,0,0,.45)", 7, 116, 0, 140, 54, 190, 78, 240, 54, 264, 0); line("#fff", 6, 160, 70, 156, 160); line("#fff", 6, 220, 70, 224, 160); line("rgba(0,0,0,.4)", 6, 96, 300, 118, 214, 262, 214, 284, 300);
  } else if (kind === "space") {
    c.strokeStyle = "#e8b800"; c.lineWidth = 15; c.beginPath(); c.ellipse(x, 140, 104, 40, -0.5, 0, 7); c.stroke(); disc("#e8b800", x, 140, 44); poly("#dd0a14", 90, 214, 250, 96, 292, 62, 268, 116, 116, 236);
  } else if (kind === "stripes") for (let y = 26; y < 320; y += 74) poly("rgba(255,255,255,.95)", 38 - y * 0.09, y, 342 + y * 0.09, y, 346 + y * 0.09, y + 36, 34 - y * 0.09, y + 36);
  else if (kind === "tee") { c.fillStyle = "#dd0a14"; c.beginPath(); c.roundRect(104, 128, 172, 92, 10); c.fill(); for (const a of [122, 168, 214]) { c.beginPath(); c.roundRect(a, 106, 38, 26, 5); c.fill(); } c.fillStyle = "rgba(255,255,255,.35)"; c.fillRect(114, 138, 152, 10); }
  else if (kind === "tank") { poly(skin, 40, 0, 104, 0, 96, 60, 70, 104, 28, 110); poly(skin, 340, 0, 276, 0, 284, 60, 310, 104, 352, 110); c.fillStyle = skin; c.beginPath(); c.ellipse(x, 0, 62, 66, 0, 0, 7); c.fill(); }
  else if (kind === "flannel") { for (const k of [40, 130, 220, 310]) { c.fillStyle = "rgba(0,0,0,.42)"; c.fillRect(k - 18, 0, 36, 320); c.fillRect(0, k - 30, 380, 34); c.fillStyle = "rgba(255,255,255,.5)"; c.fillRect(k + 26, 0, 6, 320); c.fillRect(0, k + 16, 380, 6); } line("rgba(0,0,0,.6)", 6, x, 0, x, 320); for (const y of [70, 140, 210, 280]) disc("#fff", x, y, 7); }
  else if (kind === "leather") { poly("#eee9de", 140, 0, 240, 0, 214, 320, 166, 320); line("rgba(255,255,255,.5)", 6, 130, 0, 88, 78, 134, 104, 164, 320); line("rgba(255,255,255,.5)", 6, 250, 0, 292, 78, 246, 104, 216, 320); line("#c8ccd2", 7, 72, 170, 118, 156); line("#c8ccd2", 7, 308, 170, 262, 156); }
  else if (kind === "rock") tattoo(c, "skull", x, 160, 170);
  else if (kind === "hawaii") { for (let k = 0; k < 15; k++) { const a = 40 + ((k * 137) % 300), b = 24 + ((k * 83) % 280), col = ["#ffcf00", "#ff6fae", "#fff"][k % 3]; for (let n = 0; n < 5; n++) disc(col, a + Math.cos(n * 1.257) * 13, b + Math.sin(n * 1.257) * 13, 10); disc("#e2571a", a, b, 7); } line("rgba(0,0,0,.4)", 5, x, 60, x, 320); poly(skin, 140, 0, 240, 0, 190, 78); }
  else if (kind === "dungarees") { poly("#1f4f8f", 100, 120, 280, 120, 292, 216, 378, 230, 380, 320, 0, 320, 2, 230, 88, 216); poly("#1f4f8f", 66, 0, 106, 0, 128, 130, 100, 130); poly("#1f4f8f", 314, 0, 274, 0, 252, 130, 280, 130); disc("#e8b800", 116, 136, 13); disc("#e8b800", 264, 136, 13); line("#123560", 5, 142, 166, 238, 166, 232, 226, 190, 238, 148, 226, 142, 166); }
  else if (kind === "armour") { poly("#aab2bc", 60, 0, 320, 0, 330, 180, 190, 250, 50, 180); line("#5d6672", 7, 60, 0, 50, 180, 190, 250, 330, 180, 320, 0); line("#e9edf2", 6, 190, 16, 190, 230); line("#5d6672", 6, 60, 276, 320, 276); for (const a of [84, 296]) disc("#5d6672", a, 28, 8); }
  else if (kind === "bare") { line("rgba(90,45,15,.6)", 7, 96, 96, 130, 122, 176, 112); line("rgba(90,45,15,.6)", 7, 284, 96, 250, 122, 204, 112); line("rgba(90,45,15,.45)", 6, 190, 132, 190, 250); line("rgba(90,45,15,.45)", 6, 150, 184, 230, 184); disc("rgba(90,45,15,.7)", 190, 272, 6); }
  if (ink !== "none" && (kind === "bare" || kind === "tank")) { if (kind === "bare") tattoo(c, ink, 256, 92, 104); else tattoo(c, ink, x, 34, 60); }
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
