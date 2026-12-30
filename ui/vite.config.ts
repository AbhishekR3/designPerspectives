import fs from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The build goes into ../static, which ships in the npm package, so users never build the UI.
export default defineConfig({
  plugins: [
    react(),
    {
      // The licence of the typeface goes where its files go.
      name: "font-licence",
      generateBundle() {
        this.emitFile({ type: "asset", fileName: "assets/inter-OFL.txt", source: fs.readFileSync(new URL("./src/fonts/OFL.txt", import.meta.url)) });
      },
    },
  ],
  define: { __DP_EXPORT_BUILD__: "false" },
  build: {
    outDir: "../static",
    emptyOutDir: true,
    chunkSizeWarningLimit: 2200,
    // Readable, fixed file names (no content hash): the server makes the browser revalidate them (ETag).
    rollupOptions: {
      output: {
        entryFileNames: "assets/app.js",
        chunkFileNames: (chunk) => (chunk.name.startsWith("elk") ? "assets/diagram-layout.js" : "assets/[name].js"),
        assetFileNames: (asset) => (asset.names.some((n) => n.endsWith(".css")) ? "assets/app[extname]" : "assets/[name][extname]"),
      },
    },
  },
  server: {
    // The UI imports the API types from ../src/shared.
    fs: { allow: [".."] },
    // No CORS answers: the dev page is same-origin, and the default would let a page on another localhost port read
    // the project's answers (the model, the code files) through this server.
    cors: false,
    // changeOrigin stays false (the short string form would turn it on): dp serve compares the page's Origin with the Host the
    // request was sent to (src/server/requestProtection.ts), so both must name this dev server, or every change is refused.
    proxy: { "/api": { target: "http://127.0.0.1:8765", changeOrigin: false } },
  },
});
