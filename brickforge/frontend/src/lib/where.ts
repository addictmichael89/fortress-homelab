/** True in the travel app: the studio packed into a phone, with no service behind it. */
declare const __VERSION__: string;                   // from the VERSION file, by vite.config.ts
export const VERSION = __VERSION__;
export const TRAVEL = import.meta.env.VITE_TRAVEL === "1";
const HERE: [RegExp, string][] = [[/^\/api\/assets\/part\//, "pack/parts/"], [/^\/files\/textures\//, "pack/textures/"], [/^\/files\/hdri\//, "pack/hdri/"], [/^\/api\/music\//, "pack/music/"]];
/** Where a file of the service is found: at the service, or in the travel app's own pack. */
export const file = (url: string) => { const h = TRAVEL && HERE.find(([from]) => from.test(url)); return h ? url.replace(h[0], h[1]) : url; };
