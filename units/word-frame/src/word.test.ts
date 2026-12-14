// @vitest-environment node
// What the Word viewer's source must keep true (the frame itself is proved in real browsers by scripts/meter/fileview-word-proof.mjs).
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const dir = path.resolve(__dirname);
const read = (f: string) => readFileSync(path.join(dir, f), "utf8");
// The shared Office part is the installed office-frame-kit: its src/ is found from its package.json.
const kitDir = path.join(path.dirname(createRequire(import.meta.url).resolve("@kaigilb/gilbplatformcode-office-frame-kit/package.json")), "src");
const readKit = (f: string) => readFileSync(path.join(kitDir, f), "utf8");
const officeSources = readdirSync(kitDir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"));

describe("word.ts", () => {
  it("imports the resolver's shim before the library, so the library's own Blob is seen", () => {
    const imports = read("word.ts").split("\n").filter((l) => l.startsWith("import "));
    expect(imports[0]).toContain('"@kaigilb/gilbplatformcode-office-frame-kit/shim"');
    expect(imports.findIndex((l) => l.includes("@silurus/ooxml"))).toBeGreaterThan(0);
  });

  it("asks for no web font and no address: no `fonts` option, no font source, no fetch or Worker of its own", () => {
    const code = read("word.ts").replace(/\/\/.*$/gm, "");
    expect(code).not.toMatch(/\bfonts\s*:/);
    expect(code).not.toMatch(/googleFonts|fontFiles|fontCss|fontResolver/);
    expect(code).not.toMatch(/\bfetch\s*\(/);
    expect(code).not.toMatch(/new\s+Worker\s*\(/);
    expect(code).not.toMatch(/https?:\/\//);
  });

  it("opens the file through the picture pre-pass and passes the parser's wasm by the resolver's address", () => {
    // The frame's work moved to the Office part shared with PowerPoint (office/scrollFrame.ts); word.ts names the wasm.
    const code = read("word.ts");
    const shared = readKit("scrollFrame.ts");
    expect(shared).toContain("prepass(c.host.file)");
    expect(code).toContain('wasmName: "docx_parser_bg.wasm"');
    expect(shared).toMatch(/resolver\.allow\(spec\.wasmName/);
    expect(code).toMatch(/wasmUrl/);
  });

  it("sends a link to the app instead of opening a window, and never leaves the frame", () => {
    const code = readKit("scrollFrame.ts");
    expect(code).toMatch(/window\.open\s*=/);
    expect(code).toContain('type: "link"');
  });

  it("uses the shared Office part only through ./office/ (so Excel and PowerPoint plug into the same files)", () => {
    expect(officeSources.sort()).toEqual(["host.ts", "index.ts", "prepass.ts", "resolver.ts", "scrollFrame.ts", "shim.ts"]);
  });

  it("keeps the same viewer commands as the PDF viewer (the app's toolbar is one)", () => {
    // "page" is the case of the shared part's `spec.noun`, which word.ts sets to "page".
    const code = readKit("scrollFrame.ts");
    expect(read("word.ts")).toContain('noun: "page"');
    expect(code).toContain("case c.spec.noun");
    for (const c of ["zoom", "fit", "find", "findNext", "findPrev", "findClose"]) expect(code).toContain(`case "${c}"`);
  });
});
