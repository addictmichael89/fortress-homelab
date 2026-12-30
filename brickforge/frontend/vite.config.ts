import { readFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const api = process.env.BRICKFORGE_API ?? "http://127.0.0.1:9390";
export default defineConfig(({ mode }) => ({
  base: mode === "travel" ? "./" : "/",
  define: { __VERSION__: JSON.stringify(readFileSync(new URL("../VERSION", import.meta.url), "utf8").trim()) },
  plugins: [react()],
  build: { chunkSizeWarningLimit: 1600 },
  server: { proxy: { "/api": api, "/files": api, "/ws": { target: api, ws: true } } },
}));
