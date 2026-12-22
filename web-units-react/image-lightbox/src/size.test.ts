// @vitest-environment node
// The script a built page sends stays within 5 KB gzipped; the check fails above its limit.
import { expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/check-size.mjs", import.meta.url));
const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

test("the starter script is at most 1.5 KB and the viewer at most 8.5 KB, gzipped", () => {
  const r = run();
  expect(r.status, r.stderr).toBe(0);
});
test("the size check fails above the limit", () => {
  const r = run("100");
  expect(r.status, r.stdout).toBe(1);
  expect(r.stderr).toMatch(/FAIL/);
});
