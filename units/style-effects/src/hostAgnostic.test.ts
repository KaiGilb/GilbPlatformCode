// @vitest-environment node
// The host-agnostic check passes on the shipped source and FAILS on each planted fault. It runs the
// real script against a scratch copy of src/.
import { describe, expect, test } from "vitest";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const unit = fileURLToPath(new URL("..", import.meta.url));
const script = join(unit, "scripts", "check-host-agnostic.mjs");

const GOOD_BEHAVIOR = `export function attach(root) {
  const mq = matchMedia("(prefers-reduced-motion: reduce)");
  if (mq.matches) return () => {};
  return () => {};
}
`;

function runWithPlant(file: string, text: string) {
  const dir = mkdtempSync(join(tmpdir(), "hostcheck-"));
  try {
    cpSync(join(unit, "src"), join(dir, "src"), { recursive: true });
    if (file.includes("/")) mkdirSync(join(dir, "src", file.split("/").slice(0, -1).join("/")), { recursive: true });
    writeFileSync(join(dir, "src", file), text);
    return spawnSync(process.execPath, [script, dir], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("host-agnostic check", () => {
  test("the shipped source passes", () => {
    const r = spawnSync(process.execPath, [script], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
  });
  test.each([
    ["an import from an app", "planted.ts", `import { AppShell } from "../../SomeApp/src/components/AppShell";`],
    ["a multi-line import from an app", "planted.ts", `import {\n  AppShell,\n} from "../../SomeApp/src/components/AppShell";`],
    ["an import from another package", "planted.ts", `import { x } from "some-package";`],
    ["a template-literal dynamic import", "planted.ts", "export const m = () => import(`../SomeApp/x`);"],
    ["a hardcoded host", "planted.ts", `export const U = "https://gilb.com/app/";`],
    ["a host in a comment", "planted.ts", "// the live app is at localhost:4000\nexport const k = 1;"],
    ["a CSS @import", "planted.css", `@import "../../SomeApp/src/styles/tokens.css";`],
    ["a CSS url()", "planted.css", `.x { background: url("https://example.test/a.png"); }`],
    ["a CSS url() of a data image that is not SVG", "planted.css", `.x { background: url("data:image/png;base64,AAAA"); }`],
    ["an unquoted CSS url() of an SVG", "planted.css", `.x { background: url(data:image/svg+xml,%3Csvg/%3E); }`],
    ["a vault host in a file", "planted.ts", `export const U = "https://x.gilb.com";`],
    ["a vault host in a CSS file", "planted.css", `/* https://x.gilb.com */ .x { color: red; }`],
    ["a CSS accent-ink with a white fallback (use --on-accent)", "planted.css", `.x { color: var(--accent-ink, #ffffff); }`],
    ["a CSS accent-ink with a short white fallback", "planted.css", `.x { color: var(--accent-ink, #fff); }`],
    ["an import of another unit's package", "planted.ts", `import { x } from "@kaigilb/gilbplatformcode-style-runtime";`],
  ] as const)("a planted %s fails", (_name, file, text) => {
    const r = runWithPlant(file, text);
    expect(r.status, r.stdout).toBe(1);
    expect(r.stderr).toMatch(/FAIL/);
  });
  test.each([
    ["fetch", `fetch("/x");`],
    ["XMLHttpRequest", `new XMLHttpRequest();`],
    ["localStorage", `localStorage.getItem("k");`],
    ["eval", `eval("1");`],
    ["new Function", `new Function("return 1");`],
    ["an import", `import { x } from "react";`],
  ])("a behavior.js with %s fails", (_n, line) => {
    const r = runWithPlant("recipes/planted-effect/behavior.js", `${GOOD_BEHAVIOR}\n${line}\n`);
    expect(r.status, r.stdout).toBe(1);
    expect(r.stderr).toMatch(/behavior\.js/);
  });
  test("a behavior.js without attach() or without a reduced-motion check fails", () => {
    expect(runWithPlant("recipes/planted-effect/behavior.js", `export const x = 1;\n`).status).toBe(1);
    expect(runWithPlant("recipes/planted-effect/behavior.js", `export function attach(root) { return () => {}; }\n`).status).toBe(1);
  });
  test("a clean behavior.js passes", () => {
    const r = runWithPlant("recipes/planted-effect/behavior.js", GOOD_BEHAVIOR);
    expect(r.status, r.stderr).toBe(0);
  });
  test("an inline SVG url() is allowed, for grain and halftone", () => {
    const r = runWithPlant("planted.css", `.x { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E"); }`);
    expect(r.status, r.stderr).toBe(0);
  });
  test("an empty src is an error, not a pass", () => {
    const dir = mkdtempSync(join(tmpdir(), "hostcheck-"));
    try {
      expect(spawnSync(process.execPath, [script, dir], { encoding: "utf8" }).status).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
