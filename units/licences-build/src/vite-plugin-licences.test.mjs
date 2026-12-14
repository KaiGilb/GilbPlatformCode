// The licences list has a fixed name and no chunk holds a hashed address of it. The dist checks need a build (`npm run build`); without one they are skipped, loudly.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
// Ported from the source app; changes are named in the README (test changes), each marked "unit:" here.
import { afterAll, describe, expect, it } from "vitest";
import { licencesPlugin, LICENCES_FILE } from "./vite-plugin-licences.mjs";
import { buildApp, makeAppRoot } from "../test/appRoot.mjs";

// unit: a made-up app folder, built by a real Vite build in its own process (the source tests read the app's own dist/ and skipped when it was not built).
const app = makeAppRoot();
afterAll(() => app.remove());
const result = buildApp(app.root);
if (result.status !== 0) throw new Error(`the made-up app did not build:\n${result.stdout}\n${result.stderr}`);
const dist = path.join(app.root, "dist");
const built = existsSync(path.join(dist, LICENCES_FILE));

describe("licences plugin", () => {
  it("the file name is fixed, and the plugin makes no virtual module", () => {
    expect(LICENCES_FILE).toBe("licences.json");
    const p = licencesPlugin();
    expect(p.resolveId).toBeUndefined();
    expect(p.load).toBeUndefined();
  });

  it("in dev it serves the list at <base>licences.json", () => {
    const p = licencesPlugin();
    p.config({}, { command: "serve" });
    p.configResolved({ root: app.root, base: "/app" });
    let mw;
    p.configureServer({ middlewares: { use: (f) => (mw = f) } });
    let body = "";
    const res = { setHeader() {}, end: (b) => (body = b) };
    let passed = false;
    mw({ url: "/app/licences.json?x=1" }, res, () => (passed = true));
    expect(passed).toBe(false);
    expect(JSON.parse(body).packages.length).toBeGreaterThan(0);
    mw({ url: "/app/@licences.json" }, res, () => (passed = true));
    expect(passed).toBe(true);
  });

  it.skipIf(!built)("dist/licences.json exists and parses", () => {
    const j = JSON.parse(readFileSync(path.join(dist, LICENCES_FILE), "utf8"));
    expect(j.packages.length).toBeGreaterThan(0);
    expect(typeof j.texts).toBe("object");
  });

  it.skipIf(!built)("no file in dist/assets holds the old placeholder or a hashed licences file name", () => {
    const files = readdirSync(path.join(dist, "assets"));
    expect(files.filter((f) => /^licences-.*\.json$/.test(f))).toEqual([]);
    for (const f of files.filter((n) => /\.(js|css|html|json)$/.test(n))) {
      const text = readFileSync(path.join(dist, "assets", f), "utf8");
      expect(text.includes("__GILB_LICENCES_URL__"), f).toBe(false);
    }
  });
});
