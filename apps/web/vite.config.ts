import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    alias: { "@countersign/core": new URL("../../packages/core/src/index.ts", import.meta.url).pathname },
    dedupe: ["react", "react-dom"],
  },
  define: { global: "globalThis" },
  server: { fs: { allow: ["../.."] } },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/@stellar") || id.includes("node_modules/@exodus")) return "stellar";
          if (id.includes("node_modules/@noble")) return "crypto";
          if (id.includes("node_modules/react")) return "react";
        },
      },
    },
  },
});
