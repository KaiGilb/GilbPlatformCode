// @vitest-environment node
// 0.5.13: POST /v1/style/apply and /v1/style/undo. REAL bridge, real temp folders, no network, no command run by the routes.
import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createBridge } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const DEP = "@kaigilb/gilbplatformcode-style-runtime";
const CAN_LINK = process.platform !== "win32";
const SHEET = { version: 1, name: "Test", tokens: { color: { accent: "#123456" } } };

let dir, home, stateDir, ws, outside, bridge, base, secret;
async function start(extra = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-style-")));
  home = path.join(dir, "home");
  stateDir = path.join(home, ".gilb-claude-code-bridge");
  fs.mkdirSync(stateDir, { recursive: true });
  ws = path.join(home, "MyCode");
  fs.mkdirSync(ws, { recursive: true });
  ws = fs.realpathSync.native(ws);
  outside = path.join(dir, "outside");
  fs.mkdirSync(outside);
  bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home, workspace: ws, stateDir, codePlatform: "darwin", env: { ...process.env }, ...extra });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  secret = (await (await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: bridge.pairingCode }) })).json()).secret;
}
afterEach(async () => {
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});
async function post(route, body, { sec = secret, origin } = {}) {
  const headers = { "content-type": "application/json", ...(sec ? { "x-bridge-secret": sec } : {}), ...(origin ? { origin } : {}) };
  const res = await fetch(`${base}${route}`, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}
const apply = (b, o) => post("/v1/style/apply", b, o);
const undo = (b, o) => post("/v1/style/undo", b, o);
const mkApp = (rel, extra = {}) => {
  const d = rel === "." ? path.join(ws, "proj") : path.join(ws, "proj", rel);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "package.json"), JSON.stringify({ name: "x", ...extra.pkg, ...(extra.pkg ? {} : { dependencies: { [DEP]: "1" } }) }));
  return d;
};
const tokens = (d) => path.join(d, "public", "style.tokens.json");
const text = (s) => `${JSON.stringify(s, null, 2)}\n`;
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const listing = (d) => fs.readdirSync(d, { recursive: true }).sort();

describe("apply and undo", () => {
  it("root starter: writes exactly the stringified sheet; undo puts the old text back byte for byte", async () => {
    await start();
    const d = mkApp(".");
    fs.mkdirSync(path.join(d, "public"));
    const old = "{\n  \"old\": true\r\n}";
    fs.writeFileSync(tokens(d), old);
    const r = await apply({ project: "proj", sheet: SHEET });
    expect(r).toEqual({ status: 200, json: { ok: true, file: "proj/public/style.tokens.json", app: ".", undo: true } });
    expect(fs.readFileSync(tokens(d), "utf8")).toBe(text(SHEET));
    expect(await undo({ project: "proj" })).toEqual({ status: 200, json: { ok: true, restored: true } });
    expect(fs.readFileSync(tokens(d), "utf8")).toBe(old);
    expect((await undo({ project: "proj" })).json.reason).toBe("nothing_to_undo");
    expect(fs.readdirSync(path.join(d, "public"))).toEqual(["style.tokens.json"]);
  });
  it("subfolder starter (app/): writes app/public/style.tokens.json and says so", async () => {
    await start();
    mkApp("app");
    fs.writeFileSync(path.join(ws, "proj", "package.json"), "{}");
    const r = await apply({ project: "proj", sheet: SHEET });
    expect(r).toEqual({ status: 200, json: { ok: true, file: "proj/app/public/style.tokens.json", app: "app", undo: true } });
    expect(fs.readFileSync(tokens(path.join(ws, "proj", "app")), "utf8")).toBe(text(SHEET));
  });
  it("devDependencies count; node_modules, dot folders and links are not candidates", async () => {
    await start();
    mkApp("web", { pkg: { devDependencies: { [DEP]: "1" } } });
    mkApp("node_modules/x");
    mkApp(".hidden");
    expect((await apply({ project: "proj", sheet: SHEET })).json.app).toBe("web");
  });
  it("errors: not_starter, several_apps then app chooses, bad_app", async () => {
    await start();
    fs.mkdirSync(path.join(ws, "proj"));
    expect(await apply({ project: "proj", sheet: SHEET })).toEqual({ status: 409, json: { ok: false, reason: "not_starter" } });
    mkApp(".");
    mkApp("app");
    const r = await apply({ project: "proj", sheet: SHEET });
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ ok: false, reason: "several_apps", apps: [".", "app"] });
    expect(listing(path.join(ws, "proj")).some((f) => f.endsWith("style.tokens.json"))).toBe(false);
    expect((await apply({ project: "proj", sheet: SHEET, app: "nope" })).json).toEqual({ ok: false, reason: "bad_app" });
    expect((await apply({ project: "proj", sheet: SHEET, app: "../x" })).status).toBe(400);
    expect((await apply({ project: "proj", sheet: SHEET, app: "app" })).json.app).toBe("app");
  });
  it("saved_style_wins with a styleSheetUrl; an empty one writes", async () => {
    await start();
    const d = mkApp(".");
    fs.mkdirSync(path.join(d, "src"));
    fs.writeFileSync(path.join(d, "src", "settings.ts"), 'export const settings = { styleSheetUrl: "https://x.example.test/s" };\n');
    const r = await apply({ project: "proj", sheet: SHEET });
    expect(r).toEqual({ status: 409, json: { ok: false, reason: "saved_style_wins", url: "https://x.example.test/s" } });
    expect(fs.existsSync(path.join(d, "public"))).toBe(false);
    fs.writeFileSync(path.join(d, "src", "settings.ts"), 'export const settings = { styleSheetUrl: "" };\n');
    expect((await apply({ project: "proj", sheet: SHEET })).status).toBe(200);
  });
});

describe("hostile input writes nothing", () => {
  const same = (a, b) => expect(a).toEqual(b);
  it("bad project names", async () => {
    await start();
    const d = mkApp(".");
    const before = [listing(ws), listing(outside)];
    for (const project of ["..", ".", "a/b", "a\\b", "", "a\0b", 5, null, "nope"]) {
      const r = await apply({ project, sheet: SHEET });
      expect(r, JSON.stringify(project)).toEqual({ status: 400, json: { ok: false, reason: "bad_project" } });
      expect((await undo({ project })).status).toBe(400);
    }
    same([listing(ws), listing(outside)], before);
    expect(fs.existsSync(path.join(d, "public"))).toBe(false);
  });
  it.skipIf(!CAN_LINK)("a project that is a link out of the code folder", async () => {
    await start();
    const o = path.join(outside, "p");
    fs.mkdirSync(o);
    fs.writeFileSync(path.join(o, "package.json"), JSON.stringify({ dependencies: { [DEP]: "1" } }));
    fs.symlinkSync(o, path.join(ws, "lnk"));
    const before = listing(outside);
    expect(await apply({ project: "lnk", sheet: SHEET })).toEqual({ status: 400, json: { ok: false, reason: "outside" } });
    same(listing(outside), before);
  });
  it.skipIf(!CAN_LINK)("public, or style.tokens.json, as a link", async () => {
    await start();
    const d = mkApp(".");
    fs.symlinkSync(outside, path.join(d, "public"));
    expect(await apply({ project: "proj", sheet: SHEET })).toEqual({ status: 400, json: { ok: false, reason: "outside" } });
    same(listing(outside), []);
    fs.unlinkSync(path.join(d, "public"));
    fs.mkdirSync(path.join(d, "public"));
    const victim = path.join(outside, "victim.json");
    fs.writeFileSync(victim, "keep");
    fs.symlinkSync(victim, tokens(d));
    expect(await apply({ project: "proj", sheet: SHEET })).toEqual({ status: 400, json: { ok: false, reason: "outside" } });
    expect(fs.readFileSync(victim, "utf8")).toBe("keep");
  });
  it("body over 256 KB; hostile sheets", async () => {
    await start();
    const d = mkApp(".");
    const big = await apply({ project: "proj", sheet: { version: 1, pad: "x".repeat(300 * 1024) } });
    expect(big).toEqual({ status: 413, json: { ok: false, reason: "too_big" } });
    const nest = (n) => { let o = { v: 1 }; for (let i = 1; i < n; i++) o = { o }; return o; };
    const bad = [
      '{"project":"proj","sheet":{"version":1,"__proto__":{"x":1}}}',
      '{"project":"proj","sheet":{"version":1,"a":{"constructor":1}}}',
      '{"project":"proj","sheet":{"version":1,"a":[{"prototype":1}]}}',
      JSON.stringify({ project: "proj", sheet: { version: 2 } }),
      JSON.stringify({ project: "proj", sheet: [1] }),
      JSON.stringify({ project: "proj", sheet: "x" }),
      JSON.stringify({ project: "proj", sheet: { version: 1, a: nest(8) } }), // depth 10
      JSON.stringify({ project: "proj" }),
    ];
    for (const b of bad) expect(await post("/v1/style/apply", b), b.slice(0, 60)).toEqual({ status: 400, json: { ok: false, reason: "bad_sheet" } });
    expect(fs.existsSync(path.join(d, "public"))).toBe(false);
    // depth 8 is fine, 9 is not
    const depthOf = (s) => { const w = (v) => (v && typeof v === "object" ? 1 + Math.max(0, ...Object.values(v).map(w)) : 0); return w(s); };
    const s8 = { version: 1, a: { a: { a: { a: { a: { a: { a: { a: 1 } } } } } } } };
    const s9 = { version: 1, a: { a: { a: { a: { a: { a: { a: { a: { a: 1 } } } } } } } } };
    expect([depthOf(s8), depthOf(s9)]).toEqual([8, 9]);
    expect((await apply({ project: "proj", sheet: s9 })).json.reason).toBe("bad_sheet");
    expect((await apply({ project: "proj", sheet: s8 })).status).toBe(200);
  });
  it("the undo body is capped at 4 KB", async () => {
    await start();
    mkApp(".");
    expect((await undo({ project: "proj", pad: "x".repeat(8000) })).json).toEqual({ ok: false, reason: "too_big" });
  });
});

describe("access", () => {
  it("no secret is 401; a wrong secret too; an Origin off the allow-list is refused", async () => {
    await start();
    mkApp(".");
    expect((await apply({ project: "proj", sheet: SHEET }, { sec: "" })).status).toBe(401);
    expect((await undo({ project: "proj" }, { sec: "" })).status).toBe(401);
    expect((await apply({ project: "proj", sheet: SHEET }, { sec: "0".repeat(64) })).status).toBe(401);
    const r = await apply({ project: "proj", sheet: SHEET }, { origin: "http://evil.example.test" });
    expect([401, 403]).toContain(r.status);
    expect(fs.existsSync(path.join(ws, "proj", "public"))).toBe(false);
  });
});

describe("undo", () => {
  it("nothing_to_undo with no record; changed_since after an outside edit (nothing changed)", async () => {
    await start();
    const d = mkApp(".");
    expect(await undo({ project: "proj" })).toEqual({ status: 409, json: { ok: false, reason: "nothing_to_undo" } });
    await apply({ project: "proj", sheet: SHEET });
    fs.writeFileSync(tokens(d), "edited by hand");
    expect(await undo({ project: "proj" })).toEqual({ status: 409, json: { ok: false, reason: "changed_since" } });
    expect(fs.readFileSync(tokens(d), "utf8")).toBe("edited by hand");
  });
  it("two applies in a row undo to the original file; with no file before, undo deletes it", async () => {
    await start();
    const d = mkApp(".");
    fs.mkdirSync(path.join(d, "public"));
    fs.writeFileSync(tokens(d), "ORIGINAL");
    await apply({ project: "proj", sheet: SHEET });
    await apply({ project: "proj", sheet: { ...SHEET, name: "Two" } });
    expect(fs.readFileSync(tokens(d), "utf8")).toContain("Two");
    expect((await undo({ project: "proj" })).status).toBe(200);
    expect(fs.readFileSync(tokens(d), "utf8")).toBe("ORIGINAL");
    fs.unlinkSync(tokens(d));
    await apply({ project: "proj", sheet: SHEET });
    await apply({ project: "proj", sheet: { ...SHEET, name: "Two" } });
    expect((await undo({ project: "proj" })).status).toBe(200);
    expect(fs.existsSync(tokens(d))).toBe(false);
  });
  it("the record lives in the state folder, never in the project", async () => {
    await start();
    const d = mkApp(".");
    await apply({ project: "proj", sheet: SHEET });
    const rec = path.join(stateDir, "style-undo", `${sha(fs.realpathSync.native(d))}.json`);
    const j = JSON.parse(fs.readFileSync(rec, "utf8"));
    expect(j).toMatchObject({ v: 1, appReal: fs.realpathSync.native(d), file: "public/style.tokens.json", previous: null, writtenSha256: sha(text(SHEET)) });
    expect(listing(d).some((f) => f.includes("undo"))).toBe(false);
  });
  it("a planted or garbled record gives nothing_to_undo and touches nothing", async () => {
    await start();
    const d = mkApp(".");
    await apply({ project: "proj", sheet: SHEET });
    const rec = path.join(stateDir, "style-undo", `${sha(fs.realpathSync.native(d))}.json`);
    const good = JSON.parse(fs.readFileSync(rec, "utf8"));
    const keep = fs.readFileSync(tokens(d), "utf8");
    const victim = path.join(outside, "v.json");
    fs.writeFileSync(victim, "keep");
    for (const bad of [{ ...good, appReal: outside }, { ...good, v: 2 }, { ...good, file: "../../outside/v.json" }, { ...good, file: "package.json" }, { ...good, writtenSha256: "zz" }, { ...good, previous: 5 }]) {
      fs.writeFileSync(rec, JSON.stringify(bad));
      expect(await undo({ project: "proj" })).toEqual({ status: 409, json: { ok: false, reason: "nothing_to_undo" } });
    }
    fs.writeFileSync(rec, "{not json");
    expect((await undo({ project: "proj" })).json.reason).toBe("nothing_to_undo");
    expect(fs.readFileSync(tokens(d), "utf8")).toBe(keep);
    expect(fs.readFileSync(victim, "utf8")).toBe("keep");
    expect(fs.readFileSync(path.join(d, "package.json"), "utf8")).toContain(DEP);
  });
});

describe("hello", () => {
  it("the paired hello carries styleApply: true and the build is 0.10.0; the unpaired one has no flag", async () => {
    await start();
    const paired = await (await fetch(`${base}/v1/hello`, { headers: { "x-bridge-secret": secret } })).json();
    expect(paired.styleApply).toBe(true);
    expect(paired.build).toBe("0.10.10");
    expect("styleApply" in (await (await fetch(`${base}/v1/hello`)).json())).toBe(false);
  });
});
