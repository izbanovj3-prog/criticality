import { defineConfig } from "vite";

// For GitHub Pages the app is served from https://<user>.github.io/criticality/,
// so the production build needs that sub-path as its base. Local dev stays at "/".
export default defineConfig(({ command }) => ({
  base: command === "build" ? "/criticality/" : "/",
}));
