import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { licencesPlugin } from "../scripts/licences";

const here = path.dirname(fileURLToPath(import.meta.url));

// The static export build: the same app as ONE classic (non-module) script, so a page opened from a `file:` address can load it.
// Output: ../static-export/assets/{app.js, app.css, diagram-layout.js}; the export command writes its own index.html.
// elkjs is not bundled: diagram-layout.js is a byte copy of elk.bundled.js (a classic script that sets window.ELK), loaded at run time.
export default defineConfig({
  plugins: [
    react(),
    licencesPlugin({ copied: ["elkjs"] }),
    {
      name: "copy-elk",
      closeBundle() {
        const from = path.join(here, "node_modules/elkjs/lib/elk.bundled.js");
        const to = path.join(here, "../static-export/assets/diagram-layout.js");
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
      },
    },
  ],
  // Not the drawings of all logos (ui/public): an export has those of the technologies that its model names (src/export/snapshot.ts).
  publicDir: false,
  define: { __DP_EXPORT_BUILD__: "true", "process.env.NODE_ENV": '"production"' },
  build: {
    outDir: "../static-export",
    emptyOutDir: true,
    chunkSizeWarningLimit: 2200,
    cssCodeSplit: false,
    lib: {
      entry: path.join(here, "src/main.tsx"),
      name: "DesignPerspectivesExport",
      formats: ["iife"],
      fileName: () => "assets/app.js",
      cssFileName: "assets/app",
    },
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
});
