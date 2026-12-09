// @vitest-environment node
import { describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const unit = fileURLToPath(new URL("..", import.meta.url));

describe("behaviors.generated.ts", () => {
  test("is current: it lists exactly the recipe folders that hold a behavior.js", () => {
    const r = spawnSync(process.execPath, [join(unit, "scripts", "gen-behaviors.mjs"), "--check"], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });
});
