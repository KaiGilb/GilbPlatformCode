import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "vitest/config";

// The tests get a temp folder of their own, removed at the end: they start the real connector, which clears old hand-off
// folders, and some leave a hand-off folder on purpose. Neither may touch the computer's temp folder.
const root = (process.env.GILB_TEST_TMP ??= mkdtempSync(join(tmpdir(), "gilb-test-")));

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    globalSetup: ["./src/tmpRoot.setup.mjs"],
    env: { TMPDIR: root, TEMP: root, TMP: root },
  },
});
