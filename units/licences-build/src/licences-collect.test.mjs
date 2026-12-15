// Ported from the source app; changes are named in the README (test changes), each marked "unit:" here.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { checkLicences, collectPackages, licenceAllowed, licencesJson, packageDirOf } from "./licences-collect.mjs";
import { vendoredEntries, browserPackages, checkShippedFiles } from "./vite-plugin-licences.mjs";
import { BUNDLED, sectionOf, uncoveredFiles } from "./licences-bundled.mjs";
import { makeAppRoot, unitDir } from "../test/appRoot.mjs";

// unit: the app's own regex for its own packages, which the source file held as FIRST_PARTY; a host passes it as the `firstParty` option.
const APP_FIRST_PARTY = /^(@kaigilb\/gilbplatformcode-|gilb-(stakeholders|stakeholders-ui|signin|photo)$)/;
// unit: a made-up app folder (test/appRoot.mjs) in place of the app's own root.
const app = makeAppRoot();
const root = app.root;
const fx = path.join(root, "node_modules/.tmp/licences-fixture");
const pkg = (dir, json, files = {}) => {
  mkdirSync(path.join(fx, "node_modules", dir), { recursive: true });
  writeFileSync(path.join(fx, "node_modules", dir, "package.json"), JSON.stringify(json));
  for (const [n, t] of Object.entries(files)) writeFileSync(path.join(fx, "node_modules", dir, n), t);
};
beforeAll(() => {
  rmSync(fx, { recursive: true, force: true });
  pkg("alpha", { name: "alpha", version: "1.2.3", license: "MIT", repository: "github:me/alpha" }, { LICENSE: "MIT text\n", "NOTICE.md": "a notice\n", "README.md": "no" });
  pkg("@sc/beta", { name: "@sc/beta", version: "2.0.0", license: "(MIT OR GPL-3.0-only)", repository: { url: "git+https://github.com/sc/beta.git" } });
  pkg("gilb-stakeholders", { name: "gilb-stakeholders", version: "0.3.0", private: true });
  pkg("gamma", { name: "gamma", version: "0.1.0", license: "GPL-3.0-only" });
  pkg("delta", { name: "delta", version: "0.2.0" });
  pkg("@kaigilb/gilbplatformcode-unit", { name: "@kaigilb/gilbplatformcode-unit", version: "1.0.0" });
  pkg("@resvg/resvg-wasm", { name: "@resvg/resvg-wasm", version: "2.6.2", license: "MPL-2.0" });
});
afterAll(() => {
  rmSync(fx, { recursive: true, force: true });
  app.remove();
});

const ids = (...rel) => rel.map((r) => path.join(fx, "node_modules", r));

describe("packageDirOf", () => {
  it("finds the package under the last node_modules, scoped or not", () => {
    expect(packageDirOf("/r/node_modules/a/lib/x.js")).toBe("/r/node_modules/a");
    expect(packageDirOf("/r/node_modules/@s/b/dist/x.js?raw")).toBe("/r/node_modules/@s/b");
    expect(packageDirOf("/r/node_modules/a/node_modules/c/i.js")).toBe("/r/node_modules/a/node_modules/c");
    expect(packageDirOf("node_modules/pdfjs-dist/cmaps/")).toBe("node_modules/pdfjs-dist");
    expect(packageDirOf("/r/src/own.ts")).toBeNull();
    expect(packageDirOf("\0virtual:x")).toBeNull();
  });
});

describe("collectPackages", () => {
  it("lists each package once with version, licence, source and its LICENSE and NOTICE text", () => {
    const list = collectPackages(ids("alpha/a.js", "alpha/b.js", "@sc/beta/i.js", "delta/x.js", "@kaigilb/gilbplatformcode-unit/u.js", "gilb-stakeholders/s.js"), fx, [], APP_FIRST_PARTY);
    expect(list.map((p) => `${p.name}@${p.version}`)).toEqual(["@sc/beta@2.0.0", "alpha@1.2.3", "delta@0.2.0"]);
    const alpha = list.find((p) => p.name === "alpha");
    expect(alpha).toMatchObject({ license: "MIT", source: "https://github.com/me/alpha" });
    expect(alpha.text).toBe("MIT text\n\n----\n\na notice");
    expect(list.find((p) => p.name === "@sc/beta").source).toBe("https://github.com/sc/beta");
  });
  it("a git@github.com source becomes a web address", () => {
    pkg("epsilon", { name: "epsilon", version: "1.0.0", license: "ISC", repository: "git@github.com:me/epsilon" });
    expect(collectPackages(ids("epsilon/e.js"), fx)[0].source).toBe("https://github.com/me/epsilon");
  });
  it("a vendored entry replaces the npm package it stands for", () => {
    const v = [{ name: "resvg", replaces: "@resvg/resvg-wasm", version: "2.6.2", license: "MPL-2.0", source: "https://github.com/linebender/resvg", text: "MPL" }];
    const list = collectPackages(ids("@resvg/resvg-wasm/i.js", "alpha/a.js"), fx, v);
    expect(list.map((p) => p.name)).toEqual(["alpha", "resvg"]);
  });
  it("reads the real vendored parts: resvg, Liberation, Foxit", () => {
    const v = vendoredEntries(root);
    expect(v.slice(0, 3).map((e) => `${e.name}|${e.license}`)).toEqual(["resvg|MPL-2.0", "Liberation Sans|OFL-1.1", "Foxit standard fonts (in pdfjs-dist)|BSD-3-Clause"]);
    expect(v.every((e) => e.text.length > 500)).toBe(true);
    expect(browserPackages(root, [path.join(root, "node_modules/react/index.js")]).map((p) => p.name)).toEqual(expect.arrayContaining(["react", "resvg", "Liberation Sans"]));
  });
});

describe("parts bundled inside a package", () => {
  it("every row names its package, reads its text from a file, and has a licence the check allows", () => {
    const rows = vendoredEntries(root).filter((e) => e.inside);
    expect(rows.map((e) => e.name)).toEqual(BUNDLED.map((b) => b.name));
    for (const e of rows) {
      expect(e.text.length, e.name).toBeGreaterThan(300);
      // A row that takes a part of a long notice shows that part, not the whole notice.
      if (BUNDLED.find((b) => b.name === e.name).texts.some((t) => t.sections)) expect(e.text.length, e.name).toBeLessThan(e.license === "MPL-2.0" ? 30000 : 15000);
      expect(e.version, e.name).toMatch(/^\d/);
      expect(licenceAllowed(e.license, e.name), `${e.name}: ${e.license}`).toBe(true);
    }
    // MPL-2.0 is the one with a source address that holds the file (resvg's row does the same).
    expect(rows.find((e) => e.license === "MPL-2.0").source).toMatch(/^https:\/\/github\.com\/LibreOffice\/core\/blob\/[0-9a-f]{40}\//);
  });
  it("every MPL-2.0 row carries the MPL text itself, not only its address: resvg's and the LibreOffice preset shapes'", () => {
    const mpl = vendoredEntries(root).filter((e) => e.license === "MPL-2.0");
    expect(mpl.map((e) => e.name)).toEqual(["resvg", "LibreOffice preset shapes"]);
    for (const e of mpl) {
      expect(e.text, e.name).toMatch(/Mozilla Public License Version 2\.0/);
      expect(e.text, e.name).toMatch(/1\.1\. "Contributor"/);
      expect(e.text, e.name).toMatch(/Exhibit B - "Incompatible With Secondary Licenses" Notice/);
    }
    expect(mpl[1].text).toMatch(/presetShapeDefinitions\.xml/);
  });
  it("resvg's row says plainly that the wasm was changed in one place (the memory maximum, in pages) and nothing else, keeps the MPL text and the unmodified source address", async () => {
    const { RESVG_MEMORY_MAX_PAGES } = await import("@kaigilb/gilbplatformcode-fileview-frames-plugin");
    const row = vendoredEntries(root).find((e) => e.name === "resvg");
    expect(row.source).toBe("https://github.com/linebender/resvg");
    expect(row.text).toMatch(/^CHANGED BY GILBAPP: the resvg wasm file shipped here was changed in ONE place: the maximum of its memory section\./);
    expect(row.text).toContain(`maximum ${RESVG_MEMORY_MAX_PAGES} pages`);
    expect(row.text).toContain(`${RESVG_MEMORY_MAX_PAGES} x 64 KiB`);
    expect(row.text).toMatch(/Nothing else in the file is changed/);
    expect(row.text).toMatch(/scripts\/resvg-memory-cap\.mjs, capMemory\(wasmBytes, maxPages\)/);
    expect(row.text).toMatch(/Source of the unmodified file: https:\/\/github\.com\/linebender\/resvg/);
    expect(row.text).toMatch(/Mozilla Public License Version 2\.0/);
    // The allowance's own comment names the same number.
    expect(readFileSync(path.join(unitDir, "src/licences-collect.mjs"), "utf8")).toContain(`memory maximum set to ${RESVG_MEMORY_MAX_PAGES} pages at build time (Kai, 2026-12-13`);
  });
  it("the resvg row and the dist LICENSE.txt both hold the whole source of capMemory, so no private repo is needed to see the change", async () => {
    const { capMemory } = await import("@kaigilb/gilbplatformcode-fileview-frames-plugin");
    const { NOTICE_FILES } = await import("@kaigilb/gilbplatformcode-fileview-frames-plugin/plugin");
    const src = "export " + capMemory.toString();
    expect(vendoredEntries(root).find((e) => e.name === "resvg").text).toContain(src);
    expect(NOTICE_FILES.svg["LICENSE.txt"].map((p) => p.text ?? "").join("")).toContain(src);
  });
  it("sectionOf cuts a Markdown text at its headings", () => {
    const md = "# T\nintro\n## A\na1\n### A.1\na11\n## B\nb1\n";
    expect(sectionOf(md, "## A")).toBe("## A\na1\n### A.1\na11");
    expect(sectionOf(md, "### A.1")).toBe("### A.1\na11");
    expect(sectionOf(md, "## Z")).toBe("");
  });
  it("the licence rows of the notice each carry the words that make them what they are", () => {
    const text = (name) => vendoredEntries(root).find((e) => e.name.startsWith(name)).text;
    expect(text("LibreOffice preset shapes")).toMatch(/Mozilla Public License 2\.0[\s\S]*presetShapeDefinitions\.xml/);
    expect(text("Rust crates")).toMatch(/unicode-ident[\s\S]*Apache License/);
    expect(text("Unicode character data")).toMatch(/UNICODE LICENSE V3/);
    expect(text("Adobe Symbol")).toMatch(/Adobe Symbol Encoding to Unicode[\s\S]*attached\./);
  });
  it("the JSON keeps `inside` for those rows only", () => {
    const out = JSON.parse(licencesJson(collectPackages([], fx, vendoredEntries(root))));
    expect(out.packages.filter((p) => p.inside).map((p) => p.inside).sort()).toEqual(["@silurus/ooxml", "@silurus/ooxml", "@silurus/ooxml", "@silurus/ooxml", "pdfjs-dist", "pdfjs-dist", "pdfjs-dist"]);
    expect(out.packages.find((p) => p.name === "resvg").inside).toBeUndefined();
  });
  it("a package's THIRD_PARTY_NOTICES file counts as its notice", () => {
    pkg("zeta", { name: "zeta", version: "1.0.0", license: "MIT" }, { LICENSE: "MIT zeta", "THIRD_PARTY_NOTICES.md": "crates: a, b", "third-party-notices.txt": "more" });
    expect(collectPackages(ids("zeta/z.js"), fx)[0].text).toBe("MIT zeta\n\n----\n\nTHIRD_PARTY_NOTICES.md".replace("THIRD_PARTY_NOTICES.md", "crates: a, b") + "\n\n----\n\nmore");
  });
  it("uncoveredFiles names a shipped non-code file that no npm row, bundled row or own file accounts for", () => {
    const rows = vendoredEntries(root);
    const common = { originals: new Map([["assets/font-1.woff2", ["node_modules/@fontsource/x/files/f.woff2"]]]), packageNames: new Set(["@fontsource/x"]), rows, root, packageOf: (id) => id.split("node_modules/")[1].split("/").slice(0, 2).join("/") };
    const files = ["assets/index-1.js", "assets/a.css", "assets/font-1.woff2", "assets/fileview-pdf-jbig2-0123456789.wasm", "assets/fileview-pdf-lazy-0123456789.json", "assets/mystery-1.wasm", "assets/fileview-pdf-other-0123456789.wasm", "licences.json", "favicon.ico"];
    expect(uncoveredFiles({ files, ...common })).toEqual(["assets/mystery-1.wasm", "assets/fileview-pdf-other-0123456789.wasm"]);
    // Take the JBIG2 row away and its wasm is named.
    const without = rows.filter((r) => r.name !== "JBIG2 decoder (wasm)");
    expect(uncoveredFiles({ files, ...common, rows: without })).toContain("assets/fileview-pdf-jbig2-0123456789.wasm");
  });
  it("checkShippedFiles throws one clear line per file", () => {
    const out = path.join(fx, "dist");
    mkdirSync(path.join(out, "assets"), { recursive: true });
    writeFileSync(path.join(out, "assets", "mystery-1.wasm"), "x");
    writeFileSync(path.join(out, "assets", "app-1.js"), "x");
    expect(() => checkShippedFiles({ root, outDir: out, list: [], originals: new Map() })).toThrow(/licences: assets\/mystery-1\.wasm ships in dist\/ but no licence row accounts for it\./);
  });
});

describe("the licence check", () => {
  it("accepts the listed licences and A OR B with one of them", () => {
    for (const l of ["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD", "OFL-1.1", "CC0-1.0", "Unlicense", "(MIT OR GPL-3.0-only)", "(MPL-2.0 OR Apache-2.0)", "MIT AND ISC"]) expect(licenceAllowed(l, "x"), l).toBe(true);
  });
  it("refuses others: GPL, unknown, empty, one side of AND, MPL for any package but resvg", () => {
    for (const l of ["GPL-3.0-only", "UNLICENSED", "", undefined, "SEE LICENSE IN LICENSE.md", "MIT AND GPL-2.0", "LGPL-2.1", "MPL-2.0"]) expect(licenceAllowed(l, "x"), String(l)).toBe(false);
    expect(licenceAllowed("MPL-2.0", "@resvg/resvg-wasm")).toBe(true);
    expect(licenceAllowed("MPL-2.0", "LibreOffice preset shapes")).toBe(true);
    expect(licenceAllowed("Unicode-3.0", "x")).toBe(true);
  });
  it("fails the build, naming the package, on an unknown licence", () => {
    const list = collectPackages(ids("alpha/a.js", "gamma/g.js", "delta/d.js"), fx);
    expect(() => checkLicences(list)).toThrow(/delta@0\.2\.0 \(no licence\), gamma@0\.1\.0 \(GPL-3\.0-only\)/);
    expect(() => checkLicences(list.filter((p) => p.name === "alpha"))).not.toThrow();
  });
});

describe("licencesJson", () => {
  it("keeps one copy of a text that several packages share", () => {
    const same = { version: "1", license: "MIT", source: "", text: "same" };
    const out = JSON.parse(licencesJson([{ name: "a", ...same }, { name: "b", ...same }, { name: "c", ...same, text: "" }]));
    expect(Object.keys(out.texts)).toHaveLength(1);
    expect(out.packages[0].text).toBe(out.packages[1].text);
    expect(out.packages[2].text).toBeNull();
  });
});
