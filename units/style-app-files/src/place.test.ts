// @vitest-environment node
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import { stampHostElements, stylePlacePicker } from "./place.mjs";

const ts = createRequire(import.meta.url)("typescript");
const stamp = (code: string) => stampHostElements(ts, code, "/app/src/X.tsx", "src/X.tsx")?.code ?? code;
const srcs = (code: string) => [...stamp(code).matchAll(/<([a-z0-9]+) data-gs-src="([^"]+)"/g)].map((m) => `${m[1]}@${m[2]}`);

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("the JSX source transform", () => {
  it("stamps host elements with the app-relative file and the line", () => {
    const code = `export const A = () => (\n  <main>\n    <h1>Hi</h1>\n    <input type="text" />\n  </main>\n);\n`;
    expect(srcs(code)).toEqual(["main@src/X.tsx:2", "h1@src/X.tsx:3", "input@src/X.tsx:4"]);
  });
  it("leaves components, member components and fragments alone", () => {
    const code = `const A = () => <><Foo a="1" /><ui.Box>x</ui.Box><div>y</div></>;`;
    const out = stamp(code);
    expect(out).toContain("<Foo a=");
    expect(out).toContain("<ui.Box>");
    expect(out).toContain("<>");
    expect(srcs(code)).toEqual(["div@src/X.tsx:1"]);
  });
  it("is right with generics, comparisons and strings that hold <div", () => {
    const code = [
      `import { useState } from "react";`,
      `export function A({ a, b }: { a: number; b: number }) {`,
      `  const [s, setS] = useState<string>("<div class='x'>");`,
      `  const big = a < b ? "<span>" : \`<p>\${a < b}</p>\`;`,
      `  return (`,
      `    <section aria-label={big}>`,
      `      <button onClick={() => setS(s + "<b>")} {...{}}>{a < b ? "lt" : "ge"}</button>`,
      `    </section>`,
      `  );`,
      `}`,
    ].join("\n");
    expect(srcs(code)).toEqual(["section@src/X.tsx:6", "button@src/X.tsx:7"]);
    expect(stamp(code)).toContain(`useState<string>("<div class='x'>")`);
    const kinds = ts.transpileModule(stamp(code), { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 }, fileName: "X.tsx", reportDiagnostics: true });
    expect(kinds.diagnostics).toEqual([]);
  });
  it("uses the line where the tag starts, for a tag spread over lines", () => {
    expect(srcs(`const A = () => (\n\n  <a\n    href="x"\n  >t</a>\n);`)).toEqual(["a@src/X.tsx:3"]);
  });
  it("does not stamp twice", () => {
    expect(stampHostElements(ts, `const A = () => <div data-gs-src="keep" />;`, "/a/b.tsx", "b.tsx")).toBeNull();
  });
  it("counts lines by \\n only: U+2028 and U+2029 do not shift the line", () => {
    const code = `const a = "x\u2028y\u2029z";\nconst A = () => <div>x</div>;\n\nconst B = () => <p>y</p>;`;
    expect(srcs(code)).toEqual(["div@src/X.tsx:2", "p@src/X.tsx:4"]);
  });
  it("returns null when there is no JSX, and never throws on broken code", () => {
    expect(stampHostElements(ts, "export const a = 1;", "/a/b.tsx", "b.tsx")).toBeNull();
    expect(() => stampHostElements(ts, "const A = <div><span></div>;", "/a/b.tsx", "b.tsx")).not.toThrow();
  });
  it("gives a map whose lines are the original lines", () => {
    const code = `const A = () => (\n  <div>\n    <p>x</p>\n  </div>\n);`;
    const r = stampHostElements(ts, code, "/app/src/X.tsx", "src/X.tsx")!;
    const lines = r.map.mappings.split(";");
    expect(lines).toHaveLength(code.split("\n").length);
    expect(lines[0]).toMatch(/^AAAA$/);
    expect(lines[1]!.split(",").length).toBe(2);
    expect(r.map.sourcesContent[0]).toBe(code);
  });
});

describe("the transform plugin", () => {
  const scratch: string[] = [];
  afterEach(() => scratch.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));
  const [src] = stylePlacePicker() as unknown as [{ configResolved(c: { root: string }): void; transform(code: string, id: string): { code: string } | null }];

  it("is dev only: both plugins are apply serve, and it runs before esbuild", () => {
    const ps = stylePlacePicker() as unknown as { apply: string; enforce?: string }[];
    expect(ps.map((p) => p.apply)).toEqual(["serve", "serve"]);
    expect(ps[0]!.enforce).toBe("pre");
  });
  it("stamps nothing under vitest, or in mode test", () => {
    const unit = path.resolve(import.meta.dirname, "..");
    const code = "const A = () => <div>x</div>;";
    const id = path.join(unit, "src/Page.tsx");
    // this very run is vitest: VITEST is set
    const [a] = stylePlacePicker() as unknown as [typeof src];
    a.configResolved({ root: unit });
    expect(a.transform(code, id)).toBeNull();
    vi.stubEnv("VITEST", "");
    try {
      const [b] = stylePlacePicker() as unknown as [typeof src];
      b.configResolved({ root: unit, mode: "development" } as never);
      expect(b.transform(code, id)?.code).toContain("data-gs-src");
      const [c, client] = stylePlacePicker() as unknown as [typeof src, { configResolved(c: object): void; transformIndexHtml(): unknown[] }];
      c.configResolved({ root: unit, mode: "test" } as never);
      client.configResolved({ mode: "test" });
      expect(c.transform(code, id)).toBeNull();
      expect(client.transformIndexHtml()).toEqual([]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("stamps an app file, and skips node_modules, files outside the app, and other types", () => {
    vi.stubEnv("VITEST", "");
    const unit = path.resolve(import.meta.dirname, "..");
    const [p] = stylePlacePicker() as unknown as [typeof src];
    p.configResolved({ root: unit });
    const code = "const A = () => <div>x</div>;";
    expect(p.transform(code, path.join(unit, "src/Page.tsx?t=1"))?.code).toContain('data-gs-src="src/Page.tsx:1"');
    expect(p.transform(code, path.join(unit, "node_modules/x/Page.tsx"))).toBeNull();
    expect(p.transform(code, path.join(path.dirname(unit), "other/Page.tsx"))).toBeNull();
    expect(p.transform(code, path.join(unit, "src/Page.ts"))).toBeNull();
    vi.unstubAllEnvs();
  });
  it("leaves the file untouched, and warns once, when typescript is missing from the app", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "place-nots-"));
    scratch.push(dir);
    vi.stubEnv("VITEST", "");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const [p] = stylePlacePicker() as unknown as [typeof src];
    p.configResolved({ root: dir });
    const code = "const A = () => <div>x</div>;";
    expect(p.transform(code, path.join(dir, "src/A.tsx"))).toBeNull();
    expect(p.transform(code, path.join(dir, "src/B.tsx"))).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
