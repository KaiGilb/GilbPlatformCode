// @vitest-environment node
// The `./frameProtocol` subpath: it is in the package's exports, it resolves to the real file, it gives the protocol
// constants, and that file imports nothing (so no React and no `virtual:` module reaches a frame-side bundle).
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const source = readFileSync(new URL("./frameProtocol.ts", import.meta.url), "utf8");

describe("the ./frameProtocol subpath", () => {
  it("is exported and points at src/frameProtocol.ts", () => {
    expect(pkg.exports["./frameProtocol"]).toBe("./src/frameProtocol.ts");
  });
  it("resolves, by its package name, to that file", () => {
    const resolved = createRequire(import.meta.url).resolve("@kaigilb/gilbplatformcode-sealed-frame/frameProtocol");
    expect(resolved.endsWith("/src/frameProtocol.ts")).toBe(true);
  });
  it("gives the protocol constants", async () => {
    const m = await import("./frameProtocol");
    expect(m.MAX_LINK_CHARS).toBe(2000);
    expect(typeof m.safeLink).toBe("function");
  });
  it("has no import of react and none of a virtual: module (it has no import at all)", () => {
    expect(source).not.toMatch(/\bfrom\s+["']react/);
    expect(source).not.toMatch(/virtual:/);
    expect(source).not.toMatch(/^\s*import\b/m);
  });
});
