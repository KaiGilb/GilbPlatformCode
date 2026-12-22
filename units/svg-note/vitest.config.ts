import { defineConfig } from "vitest/config";

export default defineConfig({
  // globalSetup: one FULL run at a time on this computer; filtered and watch runs take no lock. See the file.
  test: { environment: "node", globals: false, globalSetup: ["./test/full-run-lock.mjs"] },
});
