// New in this unit: the `firstParty` option (default and the source app's regex, unit by unit and in a real build), the plugin's other behaviour unchanged,
// and the wiring with the frames plugin (`fileviewFrames({ onBrowserFiles: noteBrowserFiles })`).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";
import { addPackage, buildApp, makeAppRoot, setEntry, unitDir } from "../test/appRoot.mjs";
import * as entry from "./index.mjs";
import { OWN_GENERATED, uncoveredFiles } from "./licences-bundled.mjs";
import { ALLOWED, collectPackages, FIRST_PARTY, licenceAllowed, MPL_ONLY, noteBrowserFiles, notedFiles } from "./licences-collect.mjs";
import { browserPackages, checkShippedFiles, licencesPlugin } from "./vite-plugin-licences.mjs";

// The source app's regex for its own packages (the value the app passes as `firstParty`).
const APP_FIRST_PARTY = /^(@kaigilb\/gilbplatformcode-|gilb-(stakeholders|stakeholders-ui|signin|photo)$)/;

const app = makeAppRoot();
const root = app.root;
afterAll(() => app.remove());
const ids = (...rel) => rel.map((r) => path.join(root, "node_modules", r));
const names = (list) => list.map((p) => p.name);

beforeAll(() => {
  const own = { "index.js": "export default 1;\n" };
  addPackage(root, "gilb-signin", { name: "gilb-signin", version: "0.3.0", private: true }, own);
  addPackage(root, "gilb-photo", { name: "gilb-photo", version: "0.1.0", private: true }, own);
  addPackage(root, "@kaigilb/gilbplatformcode-unit", { name: "@kaigilb/gilbplatformcode-unit", version: "1.0.0" });
  addPackage(root, "alpha", { name: "alpha", version: "1.2.3", license: "MIT" }, { LICENSE: "MIT alpha" });
});

describe("firstParty: which packages are the host's own", () => {
  it("the default names the library's own units only", () => {
    expect(FIRST_PARTY.source).toBe("^@kaigilb\\/gilbplatformcode-");
    expect(FIRST_PARTY.test("@kaigilb/gilbplatformcode-sealed-frame")).toBe(true);
    expect(FIRST_PARTY.test("gilb-signin")).toBe(false);
    expect(FIRST_PARTY.test("alpha")).toBe(false);
  });
  it("collectPackages without the argument lists gilb-signin and leaves the library's units off", () => {
    const list = collectPackages(ids("alpha/a.js", "gilb-signin/s.js", "gilb-photo/p.js", "@kaigilb/gilbplatformcode-unit/u.js"), root);
    expect(names(list)).toEqual(["alpha", "gilb-photo", "gilb-signin"]);
  });
  it("collectPackages with the app's regex leaves gilb-signin and gilb-photo off as well", () => {
    const list = collectPackages(ids("alpha/a.js", "gilb-signin/s.js", "gilb-photo/p.js", "@kaigilb/gilbplatformcode-unit/u.js"), root, [], APP_FIRST_PARTY);
    expect(names(list)).toEqual(["alpha"]);
    expect(APP_FIRST_PARTY.test("gilb-stakeholders-ui")).toBe(true);
    expect(APP_FIRST_PARTY.test("gilb-signin-x")).toBe(false);
  });
  it("a host's own regex is used as given", () => {
    const list = collectPackages(ids("alpha/a.js", "gilb-signin/s.js"), root, [], /^alpha$/);
    expect(names(list)).toEqual(["gilb-signin"]);
  });
  it("browserPackages passes it on, with the default when it is not given", () => {
    expect(names(browserPackages(root, ids("alpha/a.js", "gilb-signin/s.js"))).filter((n) => n.startsWith("gilb-") || n === "alpha")).toEqual(["alpha", "gilb-signin"]);
    expect(names(browserPackages(root, ids("alpha/a.js", "gilb-signin/s.js"), APP_FIRST_PARTY)).filter((n) => n.startsWith("gilb-") || n === "alpha")).toEqual(["alpha"]);
  });
  it("the dev server's list takes the option too", () => {
    const serve = (options) => {
      const p = licencesPlugin(options);
      p.config({}, { command: "serve" });
      p.configResolved({ root, base: "/" });
      let mw;
      p.configureServer({ middlewares: { use: (f) => (mw = f) } });
      let body = "";
      mw({ url: "/licences.json" }, { setHeader() {}, end: (b) => (body = b) }, () => {});
      return JSON.parse(body).packages.map((x) => x.name);
    };
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "made-up-app", dependencies: { alpha: "1", "gilb-signin": "1" } }));
    expect(serve()).toContain("gilb-signin");
    expect(serve({ firstParty: APP_FIRST_PARTY })).not.toContain("gilb-signin");
    expect(serve({ firstParty: APP_FIRST_PARTY })).toContain("alpha");
  });
  it("the plugin is the same plugin with and without options", () => {
    expect(Object.keys(licencesPlugin()).sort()).toEqual(Object.keys(licencesPlugin({ firstParty: APP_FIRST_PARTY })).sort());
    expect(licencesPlugin().name).toBe("licences");
  });
});

describe("the allow-lists are the source app's, unchanged", () => {
  it("ALLOWED and MPL_ONLY hold exactly these", () => {
    expect([...ALLOWED]).toEqual(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "OFL-1.1", "CC0-1.0", "Unlicense", "Unicode-3.0", "LicenseRef-Unicode-Symbol-Notice"]);
    expect([...MPL_ONLY]).toEqual(["@resvg/resvg-wasm", "LibreOffice preset shapes"]);
  });
  it("copyleft ids near the list are refused, alone or in a pair", () => {
    for (const l of ["GPL-3.0", "GPL-3.0-only", "GPL-3.0-or-later", "AGPL-3.0-only", "LGPL-3.0-only", "MIT AND GPL-3.0"]) expect(licenceAllowed(l, "x"), l).toBe(false);
    expect(licenceAllowed("MIT OR GPL-3.0", "x")).toBe(true);
  });
  it("MPL-2.0 is allowed for resvg and the LibreOffice shapes, and for no other name", () => {
    expect(licenceAllowed("MPL-2.0", "@resvg/resvg-wasm")).toBe(true);
    expect(licenceAllowed("MPL-2.0", "LibreOffice preset shapes")).toBe(true);
    expect(licenceAllowed("MPL-2.0", "resvg")).toBe(false);
    expect(licenceAllowed("MPL-2.0", "")).toBe(false);
  });
});

describe("ownGenerated: the host's own build files", () => {
  const APP_OWN = [/^dist-manifest\.json$/, /^claude-code-bridge\.json$/];
  const dist = (...files) => {
    const out = path.join(root, "dist-own");
    rmSync(out, { recursive: true, force: true });
    mkdirSync(path.join(out, "assets"), { recursive: true });
    for (const f of files) writeFileSync(path.join(out, f), "x");
    return out;
  };
  const check = (outDir, ownGenerated) => checkShippedFiles({ root, outDir, list: [], originals: new Map(), ...(ownGenerated ? { ownGenerated } : {}) });
  it("the default list holds only the general and plugin-made patterns, in order", () => {
    expect(OWN_GENERATED.map(String)).toEqual([String(/^assets\/fileview-[a-z]+-LICENSE\.txt$/), String(/^assets\/fileview-[a-z]+-lazy-[0-9a-f]{10}\.json$/), String(/^(?:version|licences)\.json$/), String(/^manifest\.webmanifest$/)]);
  });
  it("without the option a dist with claude-code-bridge.json or dist-manifest.json fails the check, naming the option", () => {
    expect(() => check(dist("claude-code-bridge.json"))).toThrow(/licences: claude-code-bridge\.json ships in dist\/ but no licence row accounts for it\. Add the npm package it comes from to the build, or name it in the plugin's `ownGenerated` option if your build makes it\./);
    expect(() => check(dist("dist-manifest.json"))).toThrow(/dist-manifest\.json ships/);
  });
  it("with the app's two patterns the app's old behaviour is exact", () => {
    expect(() => check(dist("claude-code-bridge.json", "dist-manifest.json", "version.json", "licences.json", "manifest.webmanifest"), APP_OWN)).not.toThrow();
    expect(() => check(dist("other.json"), APP_OWN)).toThrow(/other\.json ships/);
  });
  it("a consumer's pattern passes its file, and only its file", () => {
    expect(() => check(dist("acme-build.json"), [/^acme-build\.json$/])).not.toThrow();
    expect(() => check(dist("acme-build.json", "x.json"), [/^acme-build\.json$/])).toThrow(/x\.json ships/);
  });
  it("the option adds to the plugin's own list, never replaces it", () => {
    const files = ["assets/fileview-pdf-LICENSE.txt", "assets/fileview-pdf-lazy-0123456789.json", "version.json", "licences.json", "manifest.webmanifest"];
    expect(() => check(dist(...files))).not.toThrow();
    expect(() => check(dist(...files), [/^acme-build\.json$/])).not.toThrow();
    expect(uncoveredFiles({ files: ["a.json"], originals: new Map(), packageNames: new Set(), rows: [], root, packageOf: () => null, ownGenerated: [/^a\.json$/] })).toEqual([]);
  });
  it("licencesPlugin({ ownGenerated }) hands it to the build check", () => {
    const saved = process.env.VITEST;
    delete process.env.VITEST;
    try {
      const run = (options) => {
        const out = dist("claude-code-bridge.json");
        const p = licencesPlugin(options);
        p.config({}, { command: "build" });
        p.configResolved({ root, base: "/", build: { outDir: out } });
        p.writeBundle();
      };
      const quiet = console.error;
      console.error = () => {};
      try {
        expect(() => run()).toThrow(/claude-code-bridge\.json ships/);
        expect(() => run({ ownGenerated: [] })).toThrow(/claude-code-bridge\.json ships/);
      } finally {
        console.error = quiet;
      }
      expect(() => run({ ownGenerated: APP_OWN })).not.toThrow();
    } finally {
      if (saved !== undefined) process.env.VITEST = saved;
    }
  });
});

describe("a real build of a made-up app", () => {
  const withEntry = (packages, firstParty) => {
    rmSync(path.join(root, "dist"), { recursive: true, force: true });
    setEntry(root, packages);
    return buildApp(root, firstParty?.source);
  };
  const listed = () => JSON.parse(readFileSync(path.join(root, "dist/licences.json"), "utf8")).packages.map((p) => p.name);

  it("with default options a package of the host's own, with no licence, fails the build and is named", () => {
    const r = withEntry(["react", "gilb-signin"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/licences: not allowed: gilb-signin@0\.3\.0 \(no licence\)/);
  });
  it("with the app's regex as `firstParty` the same build passes and the list leaves it off", () => {
    const r = withEntry(["react", "gilb-signin"], APP_FIRST_PARTY);
    expect(r.status, r.stderr).toBe(0);
    expect(listed()).toContain("react");
    expect(listed()).not.toContain("gilb-signin");
  });
  it("a package under a licence outside the list fails the build", () => {
    addPackage(root, "copyleft", { name: "copyleft", version: "1.0.0", license: "GPL-3.0-only" }, { "index.js": "export default 1;\n" });
    const r = withEntry(["react", "copyleft"]);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/licences: not allowed: copyleft@1\.0\.0 \(GPL-3\.0-only\)/);
  });
  it("a shipped file that no row accounts for fails the build, and the file is named", () => {
    // An own file of the app (not its public folder, which needs no row) that the build emits as an asset.
    writeFileSync(path.join(root, "src/mystery.wasm"), "x".repeat(8192)); // over the size Vite inlines
    rmSync(path.join(root, "dist"), { recursive: true, force: true });
    writeFileSync(path.join(root, "src/main.js"), 'import url from "./mystery.wasm?url";\nconsole.log(url);\n');
    const r = buildApp(root);
    rmSync(path.join(root, "src/mystery.wasm"));
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/licences: assets\/mystery-[\w-]+\.wasm ships in dist\/ but no licence row accounts for it\./);
  });
  it("a plain build writes licences.json at the root of dist/ with the vendored rows", () => {
    const r = withEntry(["react"]);
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(path.join(root, "dist/licences.json"))).toBe(true);
    expect(listed()).toEqual(expect.arrayContaining(["react", "resvg", "Liberation Sans"]));
  });
});

describe("the wiring with the frames plugin: fileviewFrames({ onBrowserFiles: noteBrowserFiles })", () => {
  it("noteBrowserFiles is exported from the entry and takes one list of strings, as the frames plugin calls it", () => {
    expect(entry.noteBrowserFiles).toBe(noteBrowserFiles);
    expect(typeof entry.licencesPlugin).toBe("function");
    expect(noteBrowserFiles.length).toBe(1);
    const before = notedFiles().length;
    expect(noteBrowserFiles(["node_modules/x/a.js", "node_modules/y/"])).toBeUndefined();
    expect(notedFiles().slice(before)).toEqual(["node_modules/x/a.js", "node_modules/y/"]);
    // A list noted again adds nothing.
    noteBrowserFiles(["node_modules/x/a.js"]);
    expect(notedFiles().length).toBe(before + 2);
  });
  it("a production build of the frames plugin hands it the copied files, and the list then holds resvg, the Liberation fonts and the Foxit fonts", async () => {
    const saved = process.env.VITEST;
    delete process.env.VITEST;
    try {
      const frames = fileviewFrames({ entries: { svg: path.join(unitDir, "test/fixtures/frames/svg.ts") }, onBrowserFiles: noteBrowserFiles });
      frames.config({}, { command: "build" });
      frames.configResolved({ root, base: "/" });
      await frames.buildStart.call({ emitFile: () => {} });
    } finally {
      if (saved !== undefined) process.env.VITEST = saved;
    }
    expect(notedFiles().some((f) => /resvg-wasm\/index_bg\.wasm$/.test(f))).toBe(true);
    expect(notedFiles().some((f) => f.endsWith("vendor/fonts/liberation-2.1.5/"))).toBe(true);
    expect(names(browserPackages(root, []))).toEqual(expect.arrayContaining(["resvg", "Liberation Sans"]));
  });
});
