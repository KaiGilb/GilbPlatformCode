import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: {
    // The consumer's build supplies this module (sealed-frame loads it); the tests that need frames mock it, and this stub lets the import resolve.
    alias: { "virtual:fileview-frames": fileURLToPath(new URL("./test/virtualFileviewFrames.ts", import.meta.url)) },
  },
  test: { environment: "jsdom", globals: false, setupFiles: ["./test/setup.ts"] },
});
