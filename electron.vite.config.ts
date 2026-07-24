import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  main: {
    build: {
      outDir: "out/main",
      lib: {
        entry: resolve("src/main/main.ts")
      }
    }
  },
  preload: {
    build: {
      outDir: "out/preload",
      lib: {
        entry: resolve("src/preload/preload.ts"),
        formats: ["cjs"],
        fileName: () => "preload.js"
      }
    }
  },
  renderer: {
    root: resolve("src/renderer"),
    base: "./",
    build: {
      outDir: resolve("out/renderer"),
      rollupOptions: {
        input: resolve("src/renderer/index.html")
      }
    },
    plugins: [react()]
  }
});
