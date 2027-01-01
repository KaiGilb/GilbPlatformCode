// @vitest-environment node
// The committed bridge/*.mjs files are what people run. They must be exactly what a fresh build of src/ gives.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { buildAll, INJECTOR_MARKER, SIGN_MODULES, signMarker, TIME_LINE_MARKER, TIME_LINE_OPEN, TIME_LINE_CLOSE, winPushBlock, WIN_PUSH_FILES, WIN_PUSH_MARKER } from "../scripts/build-bridge.mjs";
import os from "node:os";
import { BRIDGE_BUILD } from "../bridge/bridge.mjs";

const unit = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("built == committed", () => {
  it("bridge/bridge.mjs and bridge/vite-plugin.mjs equal a fresh build (run npm run build:bridge)", () => {
    const fresh = buildAll();
    expect(Object.keys(fresh).sort()).toEqual(["bridge/bridge.mjs", "bridge/vite-plugin.mjs"]);
    for (const [file, text] of Object.entries(fresh)) {
      expect(fs.readFileSync(path.join(unit, file), "utf8") === text, `${file} differs from a fresh build`).toBe(true);
    }
  });

  it("the built bridge.mjs imports zlib itself (the inlined signCommit block needs it, bridge.ts does not)", () => {
    expect(fs.readFileSync(path.join(unit, "bridge/bridge.mjs"), "utf8")).toMatch(/^import zlib from "node:zlib";$/m);
  });

  it("the built plugin imports nothing from the bridge file (the injector and normalizeOrigin are inlined into it)", () => {
    const plugin = fs.readFileSync(path.join(unit, "bridge/vite-plugin.mjs"), "utf8");
    expect(plugin).not.toMatch(/from "\.\/bridge\.m?js"/);
    expect(plugin).toMatch(/^export \{ injectBridge, injectDefaultAllowedOrigins, normalizeOrigin \};$/m);
  });

  it("BRIDGE_BUILD is the package version", () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(unit, "package.json"), "utf8"));
    expect(BRIDGE_BUILD).toBe(pkg.version);
  });
});

// 0.4.0: the Time line reader lives once, as source, in units/time-line. The build inlines it into the one built file.
describe("the inlined Time line reader", () => {
  const built = fs.readFileSync(path.join(unit, "bridge/bridge.mjs"), "utf8");
  const count = (text, part) => text.split(part).length - 1;

  it("the built bridge.mjs has no bare import of any @kaigilb/ package", () => {
    expect(built).not.toMatch(/^\s*import\s[^;]*from\s+["']@kaigilb\//m);
    expect(built).not.toMatch(/^\s*import\s+["']@kaigilb\//m);
    expect(built).not.toMatch(/\bimport\(\s*["']@kaigilb\//);
  });

  it("holds the inline marker comment exactly once, and the block opens and closes once", () => {
    expect(count(built, TIME_LINE_MARKER)).toBe(1);
    expect(count(built, TIME_LINE_OPEN)).toBe(1);
    expect(count(built, TIME_LINE_CLOSE)).toBe(1);
  });

  it("the inlined block, run as it stands in the built file, reads every case of the unit's fixtures exactly as the unit does", () => {
    const from = built.indexOf(TIME_LINE_OPEN) + "const { extractTimeLines } = (() => {".length;
    const to = built.indexOf(TIME_LINE_CLOSE);
    expect(from).toBeGreaterThan("const { extractTimeLines } = (() => {".length);
    expect(to).toBeGreaterThan(from);
    const { extractTimeLines } = new Function(built.slice(from, to) + "\nreturn { extractTimeLines };")();
    expect(typeof extractTimeLines).toBe("function");
    const fixture = JSON.parse(fs.readFileSync(path.join(unit, "..", "time-line", "fixtures", "time-lines.json"), "utf8"));
    expect(fixture.cases.length).toBeGreaterThanOrEqual(40);
    for (const c of fixture.cases) {
      const r = extractTimeLines(c.text);
      expect(r.values, c.name).toEqual(c.values);
      expect(r.text, c.name).toBe(c.outText);
    }
  });

  it("the block has no leftover import or export, and bridge.ts has the one import line", () => {
    const block = built.slice(built.indexOf(TIME_LINE_OPEN), built.indexOf(TIME_LINE_CLOSE));
    expect(block).not.toMatch(/^(import|export) /m);
    expect(fs.readFileSync(path.join(unit, "src/bridge.ts"), "utf8").split('import { extractTimeLines } from "@kaigilb/gilbplatformcode-time-line";\n').length).toBe(2);
  });
});

// 0.4.3: the signing modules (bridge.sign) are inlined too, in a fixed order, each once, and none of them leaves an import or an `export` in the one built file.
describe("the inlined signing modules", () => {
  const built = buildAll()["bridge/bridge.mjs"];
  it("each of signCommit, signConfirm, signer and signBook is in the built file exactly once, in that order", () => {
    expect(SIGN_MODULES).toEqual(["signCommit", "signConfirm", "signer", "signBook"]);
    const at = SIGN_MODULES.map((n) => { expect(built.split(signMarker(n)).length - 1, n).toBe(1); return built.indexOf(signMarker(n)); });
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(built).not.toMatch(/from "\.\/sign[A-Za-z]*\.js"/);
  });
  it("the built file imports no module the build did not already allow (child_process is injected into the modules, not imported by them)", () => {
    for (const n of SIGN_MODULES) {
      const src = fs.readFileSync(path.join(unit, "src", `${n}.ts`), "utf8");
      const froms = [...src.matchAll(/^import (?!type)[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]);
      for (const f of froms) expect(["node:fs", "node:path", "node:crypto", "node:zlib", "./releaseAuthority.js"], `${n} imports ${f}`).toContain(f);
    }
  });
  it("the build refuses a signing module that imports something it cannot inline", () => {
    expect(fs.readFileSync(path.join(unit, "scripts/build-bridge.mjs"), "utf8")).toContain("which the build cannot inline (only fs, path, crypto, zlib, http, child_process, dns, https, net, os, string_decoder)");
  });
});

// The injector (src/bridgeInject.ts) is built into BOTH files as the same block, and the bridge carries the block's hash: the injector skew rule of bridge.sign.
describe("the inlined injector", () => {
  const built = buildAll();
  const bridge = built["bridge/bridge.mjs"], plugin = built["bridge/vite-plugin.mjs"];
  const block = (t) => { const a = t.indexOf(INJECTOR_OPEN_LINE + INJECTOR_MARKER); return t.slice(a, t.indexOf("return { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin };\n})();", a) + "return { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin };\n})();".length); };
  const INJECTOR_OPEN_LINE = "const { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin } = (() => { ";
  it("is the same text in the built bridge and the built plugin, once in each, and the bridge's INJECTOR_SHA256 is that text's sha256", () => {
    // (signCommit.ts holds the open line and the marker as two separate strings, so only the block itself has them together)
    for (const t of [bridge, plugin]) expect(t.split(INJECTOR_OPEN_LINE + INJECTOR_MARKER).length - 1).toBe(1);
    expect(block(bridge)).toBe(block(plugin));
    expect(block(bridge)).toContain(INJECTOR_MARKER);
    expect(bridge).toContain(`export const INJECTOR_SHA256 = "${createHash("sha256").update(block(plugin), "utf8").digest("hex")}";`);
    expect(plugin).not.toContain("export const INJECTOR_SHA256");
    expect(bridge).not.toMatch(/from "\.\/bridgeInject\.js"/);
    expect(plugin).not.toMatch(/from "\.\/bridgeInject\.js"/);
  });
  it("the source keeps INJECTOR_SHA256 and PLATFORM_REMOTE empty (the build and the host write them)", () => {
    const src = fs.readFileSync(path.join(unit, "src/bridge.ts"), "utf8");
    expect(src).toContain('export const INJECTOR_SHA256 = "";');
    expect(src).toContain('export const PLATFORM_REMOTE = "";');
  });
});

// Step.WinInProcessPush: src/winPush/ is inlined as one block by one import line of bridge.ts. The tests build blocks from folders of their own (and from the real files) and RUN them.
describe("the inlined winPush block", () => {
  const folder = (files, index) => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "winpush-build-"));
    for (const [n, text] of Object.entries(files)) fs.writeFileSync(path.join(d, `${n}.ts`), text);
    fs.writeFileSync(path.join(d, "index.ts"), index);
    return d;
  };
  const real = path.join(unit, "src", "winPush");
  // Spec: Step.WinInProcessPush — the build inlines the module's real files into one block that runs as it stands in the built bridge (RuleTestProbeArtefactNotDiff).
  it("runs the real wire.ts as the built bridge would hold it: a block of the real file answers a real parse", () => {
    // Wrong reading: only the transpile is checked, and a stripped export or a left-over import is found on a person's computer.
    const dir = folder({ wire: fs.readFileSync(path.join(real, "wire.ts"), "utf8") }, 'export { parseReportStatus, revsInput } from "./wire.js";\n');
    try {
      const block = winPushBlock(["parseReportStatus", "revsInput"], dir, ["wire"]);
      expect(block).toContain(WIN_PUSH_MARKER);
      expect(block).not.toMatch(/^(import|export) /m);
      const run = new Function(`${block.replace(/^const \{ [^}]* \} = /, "return ")}`);
      const { parseReportStatus, revsInput } = run();
      const l = (s) => `${(s.length + 4).toString(16).padStart(4, "0")}${s}`;
      expect(parseReportStatus(Buffer.from(`${l("unpack ok\n")}${l("ok refs/heads/main\n")}0000`)).refs).toEqual([{ ref: "refs/heads/main", ok: true }]);
      expect(revsInput("a".repeat(40), undefined)).toBe(`${"a".repeat(40)}\n`);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  // Spec: Step.WinInProcessPush — the built bridge holds the module's block once, with its node: imports hoisted under private names, and no import left that a person's computer cannot resolve.
  it("the built bridge.mjs holds the block once, opens it with the marker, and has no ./winPush import left", () => {
    // Wrong reading: only src/ is looked at, and the built file still imports "./winPush/index.js", which does not exist next to it.
    const built = fs.readFileSync(path.join(unit, "bridge/bridge.mjs"), "utf8");
    expect(built.split(WIN_PUSH_MARKER).length - 1).toBe(1);
    expect(built).not.toMatch(/from "\.\/winPush\//);
    expect(built).toMatch(/^const \{ runWinPush, winPushApplies \} = \(\(\) => \{ /m);
    for (const m of ["net", "fs", "http", "https", "tls", "path", "child_process", "stream"]) expect(built, m).toContain(`import __wp_${m} from "node:${m}";`);
  });
  it("the real folder builds as a block (every file of it is in WIN_PUSH_FILES)", () => {
    expect(winPushBlock([])).toContain(WIN_PUSH_MARKER);
    expect(WIN_PUSH_FILES).toContain("wire");
  });
  // Spec: Step.WinInProcessPush — a node: import of a winPush file becomes a hoisted import with a private name and one declaration; no name of bridge.ts is relied on.
  it("hoists node: imports under private names, declares each once for two files, and strips ./ imports", () => {
    const dir = folder(
      { a: 'import fs from "node:fs";\nimport { spawn as sp } from "node:child_process";\nexport const one = () => [typeof fs.readFileSync, typeof sp];\n', b: 'import fs from "node:fs";\nimport { one } from "./a.js";\nexport const two = () => [one(), typeof fs.statSync];\n' },
      'export { two } from "./b.js";\n',
    );
    try {
      const block = winPushBlock(["two"], dir, ["a", "b"]);
      expect(block.match(/^import __wp_node_fs from|^import __wp_fs from/gm)?.length).toBe(1);
      expect(block).toContain('import __wp_child_process from "node:child_process";');
      expect(block.split("const fs = __wp_fs;").length - 1).toBe(1);
      expect(block).toContain("const { spawn: sp } = __wp_child_process;");
      // Run it with the two hoisted modules supplied by name, as the built file's imports do.
      const body = block.replace(/^import .*\n/gm, "").replace(/^const \{ two \} = /, "return ");
      expect(new Function("__wp_fs", "__wp_child_process", body)(fs, { spawn: () => {} }).two().flat()).toEqual(["function", "function", "function"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
  it("fails the build for a file that is not in the list, a name index.ts does not export, and an import it cannot inline", () => {
    const dir = folder({ a: "export const x = 1;\n", extra: "export const y = 2;\n" }, 'export { x } from "./a.js";\n');
    const dir2 = folder({ a: 'import left from "left-pad";\nexport const x = left;\n' }, 'export { x } from "./a.js";\n');
    try {
      expect(() => winPushBlock(["x"], dir, ["a"])).toThrow(/holds \[a, extra\] but the build inlines \[a\]/);
      expect(() => winPushBlock(["nope"], dir, ["a", "extra"])).toThrow(/does not export/);
      expect(() => winPushBlock(["x"], dir2, ["a"])).toThrow(/imports "left-pad"/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(dir2, { recursive: true, force: true });
    }
  });
});
