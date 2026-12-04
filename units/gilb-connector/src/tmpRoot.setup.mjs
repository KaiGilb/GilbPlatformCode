// Removes the tests' own temp folder (vitest.config.ts makes it) when the run ends.
import { rmSync } from "node:fs";
import { basename } from "node:path";

export default function setup() {
  return () => {
    const root = process.env.GILB_TEST_TMP;
    if (root && basename(root).startsWith("gilb-test-")) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
}
