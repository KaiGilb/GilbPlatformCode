// @vitest-environment node
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mirrorCopy } from "./refresh-client-copy.mjs";

let root, src, copy;
const w = (base, rel, text) => {
  const f = join(base, rel);
  mkdirSync(join(f, ".."), { recursive: true });
  writeFileSync(f, text);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "refresh-bridge-"));
  src = join(root, "src-unit");
  copy = join(root, "copy");
  mkdirSync(copy);
  w(src, "package.json", JSON.stringify({ version: "9.9.9", files: ["src", "bridge"] }));
  w(src, "src/a.mjs", "a1");
  w(src, "bridge/bridge.mjs", "b1");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("mirrorCopy", () => {
  it("copies a changed file", () => {
    w(copy, "src/a.mjs", "old");
    const r = mirrorCopy(src, copy);
    expect(readFileSync(join(copy, "src/a.mjs"), "utf8")).toBe("a1");
    expect(r.version).toBe("9.9.9");
  });
  it("copies a new file, also in a new subfolder", () => {
    w(src, "src/deep/n.mjs", "n");
    mirrorCopy(src, copy);
    expect(readFileSync(join(copy, "src/deep/n.mjs"), "utf8")).toBe("n");
  });
  it("deletes a file that is gone from the source", () => {
    w(copy, "src/gone.mjs", "x");
    const r = mirrorCopy(src, copy);
    expect(existsSync(join(copy, "src/gone.mjs"))).toBe(false);
    expect(r.removed).toBe(1);
  });
  it("does not rewrite an unchanged file (mtime kept)", () => {
    mirrorCopy(src, copy);
    const f = join(copy, "src/a.mjs");
    const old = new Date("2020-01-01T00:00:00Z");
    utimesSync(f, old, old);
    const r = mirrorCopy(src, copy);
    expect(statSync(f).mtimeMs).toBe(old.getTime());
    expect(r.changed).toBe(0);
  });
  it("copies package.json", () => {
    w(copy, "package.json", JSON.stringify({ version: "0.0.1" }));
    mirrorCopy(src, copy);
    expect(JSON.parse(readFileSync(join(copy, "package.json"), "utf8")).version).toBe("9.9.9");
  });
  it("leaves files outside the mirrored folders alone", () => {
    w(copy, "node_modules/dep/index.js", "keep");
    w(copy, "other/file.txt", "keep");
    mirrorCopy(src, copy);
    expect(readFileSync(join(copy, "node_modules/dep/index.js"), "utf8")).toBe("keep");
    expect(readFileSync(join(copy, "other/file.txt"), "utf8")).toBe("keep");
  });
  it("does not follow a source symlink that points outside", () => {
    const outside = join(root, "outside");
    w(outside, "secret.txt", "secret");
    symlinkSync(outside, join(src, "src/link"));
    symlinkSync(join(outside, "secret.txt"), join(src, "src/secret-link.txt"));
    mirrorCopy(src, copy);
    expect(existsSync(join(copy, "src/link"))).toBe(false);
    expect(existsSync(join(copy, "src/secret-link.txt"))).toBe(false);
    expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("secret");
  });
  it("reports a missing copy folder", () => {
    expect(mirrorCopy(src, join(root, "nope"))).toEqual({ missing: true });
  });
});

describe("the script", () => {
  it("exits 1 with the sentence when the copy is not installed", () => {
    const unit = join(root, "units", "claude-code-connect");
    mkdirSync(join(unit, "scripts"), { recursive: true });
    const script = fileURLToPath(new URL("./refresh-client-copy.mjs", import.meta.url));
    writeFileSync(join(unit, "scripts", "refresh-client-copy.mjs"), readFileSync(script));
    const r = spawnSync(process.execPath, [join(unit, "scripts", "refresh-client-copy.mjs")], { encoding: "utf8", cwd: tmpdir() });
    expect(r.status).toBe(1);
    expect(r.stdout.trim()).toBe("client copy missing: run npm ci in units/claude-code-connect first");
  });
});
