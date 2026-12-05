import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  base: "./",
  build: {
    target: "es2022",
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        method: resolve(import.meta.dirname, "method.html"),
        agents: resolve(import.meta.dirname, "agents.html"),
      },
    },
  },
  worker: { format: "es" },
  test: { testTimeout: 20_000 },
});
