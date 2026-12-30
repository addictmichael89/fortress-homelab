import { api } from "./api";
import { assemble, get, set, stopAssembly, toast, view } from "./store";
import type { Spot } from "./types";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Films the table itself, without the buttons over it. What is filmed goes to the studio piece by piece. */
function camera(pid: string, job: string) {
  const v = view.it!, tall = v.size.height > v.size.width * 1.1, c = document.createElement("canvas"), g = c.getContext("2d", { alpha: false })!;
  [c.width, c.height] = tall ? [1080, 1920] : [1920, 1080];
  const eye = (from: HTMLCanvasElement) => { const k = Math.max(c.width / from.width, c.height / from.height); g.drawImage(from, (c.width - from.width * k) / 2, (c.height - from.height * k) / 2, from.width * k, from.height * k); };
  v.filming = eye; v.touch();
  const type = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/mp4"].find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(c.captureStream(30), { mimeType: type, videoBitsPerSecond: 14_000_000 });
  let sent: Promise<unknown> = Promise.resolve(), lost: Error | null = null, ran = 0, since = performance.now();
  rec.ondataavailable = (e) => { if (e.data.size) sent = sent.then(() => api.reel(pid, job, e.data)).catch((x) => { lost ??= x as Error; }); };
  const still = () => { if (rec.state === "recording") { rec.pause(); ran += performance.now() - since; } }, go = () => { if (rec.state === "paused") { since = performance.now(); rec.resume(); } };
  rec.start(3000);
  return {
    tall, still, go, get seconds() { return (ran + (rec.state === "recording" ? performance.now() - since : 0)) / 1000; },
    async stop() { const over = new Promise((r) => { rec.onstop = r; }); if (rec.state !== "inactive") { rec.stop(); await over; } v.filming = null; await sent; if (lost) throw lost; },
  };
}

/** Jeebes builds it before the camera, and the film ends at the spot where the real one stands. */
export async function filmHome(spot: Spot, tune: string | null) {
  const id = get().scene?.project.project_id, v = view.it;
  if (!id || !v || get().filming) return;
  const { job } = await api.homeFilm(id), was = get().built, tempo = get().tempo;
  set({ dialog: null, film: null, filming: true });
  v.tempo = Math.max(tempo, get().scene!.bricks.length > 600 ? 2 : 1); set({ tempo: v.tempo });
  let cam: ReturnType<typeof camera> | null = null;
  const rest = () => { if (!cam) return; if (document.hidden || get().assembly?.paused) cam.still(); else cam.go(); };
  document.addEventListener("visibilitychange", rest);
  try {
    void assemble(true);
    for (let k = 0; k < 100 && !get().assembly; k++) await wait(100);
    while (get().assembly && !get().assembly!.ids.length) await wait(100);              // the film begins when the bricks lie ready
    if (!get().assembly) throw new Error("");
    cam = camera(id, job);
    while (get().assembly) { rest(); await wait(100); }
    if (get().built === was || get().scene?.project.project_id !== id) throw new Error("");
    const cut = cam.seconds;
    for (let k = 0; k < 90 && v.worker; k++) await wait(100);                              // he takes his bow
    v.frameAll(); await wait(2600);
    const build = v.onScreen(cam.tall ? 9 / 16 : 16 / 9);
    await cam.stop();
    set({ film: { job, done: 0, of: 3, url: null } });
    await api.cutFilm(id, job, { cut, tall: cam.tall, build, spot, tune });
  } catch (e) {
    await cam?.stop().catch(() => {}); void api.dropFilm(id, job).catch(() => {}); set({ film: null });
    toast((e as Error).message || "Filming stopped", true);
  } finally { document.removeEventListener("visibilitychange", rest); v.filming = null; v.tempo = tempo; set({ filming: false, tempo }); }
}
export const stopFilm = () => stopAssembly();
