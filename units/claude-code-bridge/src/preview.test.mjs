// @vitest-environment node
/**
 * Preview (POST /v1/preview): the bridge serves a project's BUILT app (dist/ or build/) on the port the project pins, read-only, on loopback.
 * WHY these tests: the preview port is reachable by every page in every tab, so each refusal (bad name, link out, bad port, rebinding host,
 * CORS, paired origin) is tested against the running server, not read off the code.
 */
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn, spawnSync } from "node:child_process";
import { createBridge, PREVIEW_AUTO_FIRST, PREVIEW_AUTO_COUNT, previewAutoStart, previewSentence, previewFilesOnlySentence, previewPathArg, WINDOWS_NPM_SENTENCE, snapshotBuild, computerSandboxSettings, protectedPlaces } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { readJsonLines } from "./testJsonLines.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(HERE, "fake-claude.mjs");
const APP = "http://localhost:5197";
const MSG_NOBUILD = (n) => `No build yet for ${n}. Run npm run build in the project folder, then press Open again.`;
// S-RUNFIX-5: the two Open app texts, written out here and not taken from the bridge. `arg` is the path as the command shows it (quotes included).
const NPM = (platform) => (platform === "win32" ? "npm.cmd" : "npm");
const COMMAND = (platform, arg) => "give them this command to paste in a terminal: `" + NPM(platform) + " --prefix " + arg + " run dev` (if package.json is in `app` or another subfolder, add it to the path). Tell them to keep that window open and to open the address the terminal prints. If package.json has no `dev` script, tell them and add one first; for a plain HTML app, ";
const SENTENCE = (platform, arg) => "When you change the app, finish by running `" + NPM(platform) + " run build` in the folder that holds the app's package.json (the project folder, or its `app` folder). Do not start a server for the person to open: a server you start ends with your turn. The chat shows an Open app button for the built app; after a rebuild, tell them to press Open app again to see the new build. If they say Open app did not open the app, do not send them back to the button: " + COMMAND(platform, arg) + "run the build again and tell them to press Open app.";
const FILES_ONLY = (platform, arg) => "The chat shows an Open app button for the built app: after the person has run the build command you gave them, tell them to press Open app. If they say Open app did not open the app, " + COMMAND(platform, arg) + "give them the build command again and tell them to press Open app.";
// A Windows runner that stands in for macOS or Linux has backslashes in its real paths, and those rules single-quote a backslash. A real Windows computer is always `win32`.
const quoted = (p, platform) => (platform !== "win32" && p.includes("\\") ? "'" + p + "'" : '"' + p + '"');

const HAS_DEVFD = process.platform !== "win32" && fs.existsSync("/dev/fd");
let dir, bridge, base, ws, secret, logFile, extra = [];

/** A free port: the OS picks it (listen on 0), and it must be one a preview accepts (1024 or more, not another service's: 5173/5197/5251, 5432, 8780-8819...). Retries instead of scanning a range. */
const portUsable = (n) => n >= 1024 && ![5432, 3306, 6379, 27017, 8787, 8789, 5173, 5197, 5251].includes(n) && !(n >= 8780 && n <= 8819);
async function freePort() {
  for (let i = 0; i < 200; i++) {
    const p = await new Promise((resolve, reject) => { const s = net.createServer(); s.once("error", reject); s.listen(0, "127.0.0.1", () => { const n = s.address().port; s.close(() => resolve(n)); }); });
    if (portUsable(p)) return p;
  }
  throw new Error("no free port");
}
const listenOn = (host, port) => new Promise((resolve, reject) => { const s = net.createServer(); s.once("error", reject); s.listen({ host, port, exclusive: true }, () => resolve(s)); });

/** For a previewAfterPick hook: hold the picked port. EADDRINUSE means something (on Linux any outgoing connection) holds it already, which is what the test wants; any other error is a real one. True when this call took it. */
async function holdPort(port) {
  try {
    extra.push(await listenOn("127.0.0.1", port));
    return true;
  } catch (e) {
    if (e.code !== "EADDRINUSE") throw e;
    return false;
  }
}
async function start({ allowed = [APP], bridgeOpts = {}, stateDir = true } = {}) {
  dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "bridge-prev-")));
  logFile = path.join(dir, "claude.log");
  ws = path.join(dir, "MyCode");
  fs.mkdirSync(ws);
  ws = fs.realpathSync.native(ws);
  bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: allowed, workDir: path.join(dir, "work"), home: dir, workspace: ws, codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, ...(stateDir ? { stateDir: path.join(dir, "state") } : {}), ...bridgeOpts });
  await bridge.start();
  base = `http://127.0.0.1:${bridge.port}`;
  const r = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: allowed[0] }, body: JSON.stringify({ code: bridge.pairingCode }) });
  secret = (await r.json()).secret;
}
/** A project "app" with a build, an .env, a link out, and a pinned preview port. */
function mkApp(name, port, { config = `export default { preview: { port: ${port}, strictPort: true } };\n`, folder = "dist" } = {}) {
  const p = path.join(ws, name);
  fs.mkdirSync(path.join(p, folder, "assets"), { recursive: true });
  fs.writeFileSync(path.join(p, folder, "index.html"), "<!doctype html><title>APP-INDEX</title>");
  fs.writeFileSync(path.join(p, folder, "assets", "a.js"), "console.log(1)");
  fs.writeFileSync(path.join(p, folder, ".env"), "SECRET=1");
  fs.symlinkSync("/etc", path.join(p, folder, "out"));
  fs.writeFileSync(path.join(p, "package.json"), '{"name":"PKG-LEAK"}');
  if (config !== null) fs.writeFileSync(path.join(p, "vite.config.ts"), config);
  return p;
}
// connection: close on `open` only. WHY: a pooled keep-alive socket reused when the server's 5 s keepAliveTimeout fires gets ECONNRESET on a starved Windows
// runner (reproduced in plain node, .sonnet-runs/bg-live/w2-repro/repro.mjs); this test checks snapshot bytes, not connection reuse. `get` keeps its pooled sockets:
// 2000+ fresh connections time the test out on Windows (CI 4e7aed87, windows (20)).
const open = (project, sec = secret, origin = APP) => fetch(`${base}/v1/preview`, { method: "POST", headers: { connection: "close", "content-type": "application/json", origin, ...(sec ? { "x-bridge-secret": sec } : {}) }, body: JSON.stringify({ project }) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null), headers: r.headers }));
/** A raw request to the preview server: the path is sent exactly as written (fetch would tidy ../). */
const get = (port, p, { method = "GET", host = `localhost:${port}` } = {}) => new Promise((resolve, reject) => {
  const rq = http.request({ host: "127.0.0.1", port, path: p, method, headers: { host } }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
  });
  rq.on("error", reject);
  rq.end();
});
const refusedAt = (host, port) => new Promise((resolve) => { const s = net.connect({ host, port }); s.once("connect", () => { s.destroy(); resolve(false); }); s.once("error", () => resolve(true)); });
const refused = (port) => refusedAt("127.0.0.1", port);
/** Nothing listens on either family (an IPv6-less machine counts as refused). */
const nothingAt = async (port) => (await refusedAt("127.0.0.1", port)) && (await refusedAt("::1", port));
/** Whether each loopback family refuses a connection to this port: compared before and after, to show a refused port gained no listener (another program may already hold it). */
const listeners = async (port) => [await refusedAt("127.0.0.1", port), await refusedAt("::1", port)];
const inAutoRange = (n) => n >= PREVIEW_AUTO_FIRST && n < PREVIEW_AUTO_FIRST + PREVIEW_AUTO_COUNT;
/** Open a project whose pinned port is refused: it opens on a steady port, the page is there, and the refused port gained no listener. */
async function opensElsewhere(name, pinned) {
  const before = await listeners(pinned);
  const r = await open(name);
  expect(r.status, `${name} ${pinned}`).toBe(200);
  const at = Number(new URL(r.json.url).port);
  expect(inAutoRange(at), `${name} ${pinned} -> ${at}`).toBe(true);
  expect((await get(at, "/")).body).toContain("APP-INDEX");
  expect(await listeners(pinned), `${name} ${pinned}`).toEqual(before);
  return r;
}
const snaps = () => { try { return fs.readdirSync(path.join(dir, "state", "previews")); } catch { return []; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pair = async () => { const r = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: APP }, body: JSON.stringify({ code: bridge.pairingCode }) }); secret = (await r.json()).secret; };

afterEach(async () => {
  for (const s of extra) await new Promise((r) => s.close(() => r()));
  extra = [];
  await bridge?.close();
  bridge = undefined;
  if (dir) await removeTestDir(dir);
  dir = undefined;
});

describe("preview route", () => {
  it("answers 401 without the secret; 200 {url} with it; a second call reuses the server", async () => {
    // Spec: H1a.1 — paired only, start then reuse (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const port = await freePort();
    mkApp("app", port);
    expect((await open("app", "")).status).toBe(401);
    expect((await open("app", "0".repeat(64))).status).toBe(401);
    const a = await open("app");
    expect(a.status).toBe(200);
    expect(a.json).toEqual({ url: `http://localhost:${port}/`, project: "app", folder: "dist" });
    const b = await open("app");
    expect(b.status).toBe(200);
    expect(b.json).toEqual(a.json);
    expect((await get(port, "/")).status).toBe(200);
    // Any other method on the route is 405.
    const g = await fetch(`${base}/v1/preview`, { headers: { "x-bridge-secret": secret, origin: APP } });
    expect(g.status).toBe(405);
  });

  it("refuses bad project names with 400 bad-project", async () => {
    // Spec: H1a.2 — project must be one listed folder name, really inside the code folder (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    mkApp("app", await freePort());
    const outside = path.join(dir, "elsewhere");
    fs.mkdirSync(path.join(outside, "dist"), { recursive: true });
    fs.writeFileSync(path.join(outside, "dist", "index.html"), "x");
    fs.symlinkSync(outside, path.join(ws, "linked"));
    for (const bad of ["..", ".", "a/b", "a\\b", ".x", "", "nope", "linked", "x".repeat(129), "a\0b", 5, null, undefined]) {
      const r = await open(bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
      expect(r.json).toEqual({ error: "bad-project" });
    }
  });

  it("answers 404 no-build when dist and build are missing, or dist is a link", async () => {
    // Spec: H1a.3 — no real build folder, no preview (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const port = await freePort();
    const p = path.join(ws, "bare");
    fs.mkdirSync(p);
    fs.writeFileSync(path.join(p, "vite.config.ts"), `export default { preview: { port: ${port} } };`);
    let r = await open("bare");
    expect(r.status).toBe(404);
    expect(r.json).toEqual({ error: "no-build", message: MSG_NOBUILD("bare") });
    const real = path.join(dir, "realdist");
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, "index.html"), "x");
    fs.symlinkSync(real, path.join(p, "dist"));
    r = await open("bare");
    expect(r.status).toBe(404);
    expect(r.json.error).toBe("no-build");
    // A folder with no index.html is not a build either.
    fs.rmSync(path.join(p, "dist"));
    fs.mkdirSync(path.join(p, "build"));
    expect((await open("bare")).json.error).toBe("no-build");
  });

  it("answers 409 port-in-use; a project that pins a refused port, or none, gets a steady one (S-OPEN-3, S-OPEN-5)", async () => {
    // Spec: H1a.4 — a pinned port is the project's own, and only when it is free (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    mkApp("noport", 0, { config: null });
    let r = await open("noport");
    expect(r.status).toBe(200);
    const auto = Number(new URL(r.json.url).port);
    expect(auto).toBeGreaterThanOrEqual(PREVIEW_AUTO_FIRST);
    expect(auto).toBeLessThan(PREVIEW_AUTO_FIRST + PREVIEW_AUTO_COUNT);
    expect((await get(auto, "/")).body).toContain("APP-INDEX");
    fs.writeFileSync(path.join(ws, "noport", "vite.config.ts"), "export default { preview: { port: Number(process.env.P) } };");
    expect((await open("noport")).json.url).toBe(r.json.url); // not a literal port: still no pin, the same steady port
    for (const [n, port] of [["p5173", 5173], ["p5197", 5197], ["p80", 80], ["p5251", 5251], ["pown", bridge.port]]) {
      mkApp(n, port);
      await opensElsewhere(n, port);
    }
    // Held on 127.0.0.1 by another listener.
    const p4 = await freePort();
    extra.push(await listenOn("127.0.0.1", p4));
    mkApp("held4", p4);
    r = await open("held4");
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ error: "port-in-use", port: p4 });
    // Held on ::1 only (skipped when the machine has no IPv6).
    const p6 = await freePort();
    let s6;
    try { s6 = await listenOn("::1", p6); } catch { return; }
    extra.push(s6);
    mkApp("held6", p6);
    r = await open("held6");
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ error: "port-in-use", port: p6 });
  });
});

describe("preview static server", () => {
  let port;
  const up = async () => { await start(); port = await freePort(); mkApp("app", port); expect((await open("app")).status).toBe(200); };

  it("serves index.html for / and deep routes, js with its type, 404 for a missing file, HEAD without body, 405 for POST", async () => {
    // Spec: H1a.5 — GET/HEAD only, SPA fallback, fixed content types, fixed headers (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await up();
    for (const p of ["/", "/deep/route", "/deep/route/", "/?x=1"]) {
      const r = await get(port, p);
      expect(r.status, p).toBe(200);
      expect(r.body).toContain("APP-INDEX");
      expect(r.headers["content-type"]).toBe("text/html; charset=utf-8");
    }
    const js = await get(port, "/assets/a.js");
    expect(js.status).toBe(200);
    expect(js.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(js.body).toBe("console.log(1)");
    expect(js.headers["x-content-type-options"]).toBe("nosniff");
    expect(js.headers["cache-control"]).toBe("no-store");
    expect(js.headers["referrer-policy"]).toBe("no-referrer");
    expect(js.headers["set-cookie"]).toBeUndefined();
    const miss = await get(port, "/missing.js");
    expect(miss.status).toBe(404);
    expect(miss.body).not.toContain("APP-INDEX");
    const head = await get(port, "/assets/a.js", { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
    expect(head.headers["content-length"]).toBe("14");
    expect(head.headers["x-content-type-options"]).toBe("nosniff");
    const post = await get(port, "/", { method: "POST" });
    expect(post.status).toBe(405);
    expect(post.headers.allow).toBe("GET, HEAD");
    expect((await get(port, "/", { method: "OPTIONS" })).status).toBe(405);
  });

  it("never leaks content for dot-paths, encoded slashes, links out or directories", async () => {
    // Spec: H1a.6 — containment: no traversal, no dotfiles, no link out, no directory listing (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await up();
    for (const p of ["/../package.json", "/%2e%2e/package.json", "/.env", "/out/passwd", "/out", "/assets/", "/%2F..", "/%5c..", "/a%00b", "/a\\b", "/%zz", "/assets//a.js", "//assets/a.js", "/.git/config", "/assets/.x"]) {
      const r = await get(port, p);
      // A link is not copied into the snapshot, so /out is simply a path that does not exist: an app route (no extension) gets index.html, never the file behind the link.
      const spa = p.startsWith("/out") && r.status === 200;
      if (spa) expect(r.body).toContain("APP-INDEX");
      else expect([400, 404], `${p} -> ${r.status}`).toContain(r.status);
      expect(r.body).not.toMatch(spa ? /PKG-LEAK|SECRET=1|root:|a\.js/ : /PKG-LEAK|SECRET=1|root:|APP-INDEX|a\.js/);
    }
  });

  it("answers 421 for a Host that is not the preview's own", async () => {
    // Spec: H1a.7 — DNS rebinding guard on the Host header (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await up();
    for (const h of [`evil.example:${port}`, "localhost", `localhost:${port + 1}`, `localhost.evil.example:${port}`]) expect((await get(port, "/", { host: h })).status, h).toBe(421);
    for (const h of [`localhost:${port}`, `127.0.0.1:${port}`]) expect((await get(port, "/", { host: h })).status, h).toBe(200);
  });

  it("sets no CORS; an unpaired preview origin is refused by the bridge; a pinned paired origin is never served on", async () => {
    // Spec: H1a.8 — no Access-Control-* ever; the preview origin is never a bridge origin (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await up();
    for (const p of ["/", "/assets/a.js", "/missing.js", "/.env"]) expect((await get(port, p)).headers["access-control-allow-origin"], p).toBeUndefined();
    const r = await fetch(`${base}/v1/projects`, { method: "POST", headers: { origin: `http://localhost:${port}` } });
    expect(r.status).toBe(403);
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
    // An origin that is paired (or may pair) at the port the project pins: the preview opens, but not there.
    await bridge.close();
    await removeTestDir(dir);
    const p2 = await freePort();
    await start({ allowed: [`http://localhost:${p2}`, APP] });
    mkApp("app", p2);
    const c = await open("app", secret, `http://localhost:${p2}`);
    expect(c.status).toBe(200);
    expect(inAutoRange(Number(new URL(c.json.url).port))).toBe(true);
    expect(await refused(p2)).toBe(true);
  });

  it("stops every preview when the bridge closes, on unpair, and on a workspace change", async () => {
    // Spec: H1a.9 — closeBridge, unpair and workspace change close the preview servers (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await up();
    expect(await refused(port)).toBe(false);
    await fetch(`${base}/v1/unpair`, { method: "POST", headers: { "x-bridge-secret": secret, origin: APP } });
    expect(await refused(port)).toBe(true);
    await bridge.close();
    await removeTestDir(dir);
    await up();
    await bridge.close();
    expect(await refused(port)).toBe(true);
    bridge = undefined;
  });

  it("keeps at most 4 previews: a fifth closes the first", async () => {
    // Spec: H1a.4b — at most 4 previews at once (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const ports = [];
    for (let i = 0; i < 5; i++) { const p = await freePort(); ports.push(p); mkApp(`app${i}`, p); expect((await open(`app${i}`)).status).toBe(200); }
    expect(await refused(ports[0])).toBe(true);
    for (const p of ports.slice(1)) expect(await refused(p)).toBe(false);
  });
});

describe("preview: a build in the project's app folder (S-OPEN-1)", () => {
  /** A project folder: `root` and `app` each take `{ build?: "dist"|"build", port?: number, mark?: string }`. */
  function mkProject(name, { root = {}, app = null, appAsLink = null } = {}) {
    const p = path.join(ws, name);
    fs.mkdirSync(p, { recursive: true });
    const fill = (base, { build, port, mark }) => {
      fs.mkdirSync(base, { recursive: true });
      if (build) {
        fs.mkdirSync(path.join(base, build), { recursive: true });
        fs.writeFileSync(path.join(base, build, "index.html"), `<!doctype html><title>${mark ?? "X"}</title>`);
      }
      if (port) fs.writeFileSync(path.join(base, "vite.config.ts"), `export default { preview: { port: ${port}, strictPort: true } };\n`);
    };
    fill(p, root);
    if (app) fill(path.join(p, "app"), app);
    if (appAsLink) fs.symlinkSync(appAsLink, path.join(p, "app"), process.platform === "win32" ? "junction" : "dir");
    return p;
  }
  it("opens a build in app/dist with the port in app/vite.config.ts", async () => {
    await start();
    const port = await freePort();
    mkProject("starter", { app: { build: "dist", port, mark: "APP-DIST" } });
    const r = await open("starter");
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ url: `http://localhost:${port}/`, project: "starter", folder: "dist" });
    expect((await get(port, "/")).body).toContain("APP-DIST");
  });
  it("opens app/build as folder build", async () => {
    await start();
    const port = await freePort();
    mkProject("starter", { app: { build: "build", port, mark: "APP-BUILD" } });
    const r = await open("starter");
    expect(r.json).toEqual({ url: `http://localhost:${port}/`, project: "starter", folder: "build" });
  });
  it("a build in the project folder wins over one in app/, with its own port", async () => {
    await start();
    const portRoot = await freePort();
    const portApp = await freePort();
    mkProject("both", { root: { build: "dist", port: portRoot, mark: "ROOT-WINS" }, app: { build: "dist", port: portApp, mark: "APP-LOSES" } });
    const r = await open("both");
    expect(r.json.url).toBe(`http://localhost:${portRoot}/`);
    expect((await get(portRoot, "/")).body).toContain("ROOT-WINS");
    expect(await nothingAt(portApp)).toBe(true);
  });
  it("a build in app/ with the port only in the project folder takes a steady port, never the other folder's pin (never a mix of the two folders)", async () => {
    await start();
    const port = await freePort();
    mkProject("mixed", { root: { port }, app: { build: "dist" } });
    const r = await open("mixed");
    expect(r.status, JSON.stringify(r.json)).toBe(200); // the refusal says which rule answered
    expect(r.json.url).not.toBe(`http://localhost:${port}/`);
    expect(Number(new URL(r.json.url).port)).toBeGreaterThanOrEqual(PREVIEW_AUTO_FIRST);
    expect(await nothingAt(port)).toBe(true);
  });
  it("a build in the project folder with the port only in app/ takes a steady port, not app/'s pin", async () => {
    await start();
    const port = await freePort();
    mkProject("mixed2", { root: { build: "dist" }, app: { port } });
    const r = await open("mixed2");
    expect(r.status, JSON.stringify(r.json)).toBe(200); // the refusal says which rule answered
    expect(r.json.url).not.toBe(`http://localhost:${port}/`);
    expect(await nothingAt(port)).toBe(true);
  });
  it("an app that is a link (a symlink, a junction on Windows) is not used", async () => {
    await start();
    const port = await freePort();
    const real = path.join(dir, "elsewhere");
    fs.mkdirSync(real);
    fs.mkdirSync(path.join(real, "dist"));
    fs.writeFileSync(path.join(real, "dist", "index.html"), "OUT");
    fs.writeFileSync(path.join(real, "vite.config.ts"), `export default { preview: { port: ${port} } };`);
    mkProject("linked", { appAsLink: real });
    const r = await open("linked");
    expect(r.status).toBe(404);
    expect(r.json.error).toBe("no-build");
    expect(await nothingAt(port)).toBe(true);
  });
  it("no build in the project folder or in app/ is no-build; only a folder named app counts", async () => {
    await start();
    const port = await freePort();
    mkProject("empty", { root: { port }, app: { port } });
    expect((await open("empty")).json.error).toBe("no-build");
    const q = mkProject("other", { root: { port } });
    fs.mkdirSync(path.join(q, "web", "dist"), { recursive: true });
    fs.writeFileSync(path.join(q, "web", "dist", "index.html"), "x");
    expect((await open("other")).json.error).toBe("no-build");
  });
  it("a dist inside app/ that is a link out is not served", async () => {
    await start();
    const port = await freePort();
    const real = path.join(dir, "realdist");
    fs.mkdirSync(real);
    fs.writeFileSync(path.join(real, "index.html"), "OUT");
    const p = mkProject("dl", { app: { port } });
    fs.symlinkSync(real, path.join(p, "app", "dist"), process.platform === "win32" ? "junction" : "dir");
    expect((await open("dl")).json.error).toBe("no-build");
  });
});

describe("preview: a Nuxt build in .output/public (S-OPEN-4)", () => {
  const DIRLINK = process.platform === "win32" ? "junction" : "dir";
  /** A project with `.output/public/index.html` (real folders), `_nuxt/e.js`, and a pinned port; `where` is the project folder or its `app` folder. */
  function mkNuxt(name, { where = "", port = null, mark = "NUXT-OUT", dist = "link" } = {}) {
    const p = path.join(ws, name);
    const base = where ? path.join(p, where) : p;
    fs.mkdirSync(path.join(base, ".output", "public", "_nuxt"), { recursive: true });
    fs.writeFileSync(path.join(base, ".output", "public", "index.html"), `<!doctype html><title>${mark}</title>`);
    fs.writeFileSync(path.join(base, ".output", "public", "_nuxt", "e.js"), "console.log(2)");
    if (dist === "link") fs.symlinkSync(path.join(base, ".output", "public"), path.join(base, "dist"), DIRLINK); // an absolute link: what nuxt generate makes
    if (port) fs.writeFileSync(path.join(base, "nuxt.config.ts"), `export default defineNuxtConfig({ devServer: { port: ${port} } });\n`);
    return base;
  }
  it("opens the Nuxt shape: dist is an absolute link to .output/public", async () => {
    await start();
    const port = await freePort();
    mkNuxt("nx", { port });
    const r = await open("nx");
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ url: `http://localhost:${port}/`, project: "nx", folder: ".output/public" });
    expect((await get(port, "/")).body).toContain("NUXT-OUT");
    expect((await get(port, "/_nuxt/e.js")).status).toBe(200);
  });
  it("opens .output/public with no dist at all, and one in the app folder", async () => {
    await start();
    const port = await freePort();
    mkNuxt("nx2", { port, dist: "none" });
    expect((await open("nx2")).json.folder).toBe(".output/public");
    const port2 = await freePort();
    mkNuxt("nx3", { where: "app", port: port2, mark: "NUXT-APP", dist: "none" });
    const r = await open("nx3");
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ url: `http://localhost:${port2}/`, project: "nx3", folder: ".output/public" });
    expect((await get(port2, "/")).body).toContain("NUXT-APP");
  });
  it("a real dist with an index.html wins over .output/public; a dist link is skipped", async () => {
    await start();
    const port = await freePort();
    const base = mkNuxt("nx4", { port, dist: "none" });
    fs.mkdirSync(path.join(base, "dist"));
    fs.writeFileSync(path.join(base, "dist", "index.html"), "<title>REAL-DIST</title>");
    const r = await open("nx4");
    expect(r.json.folder).toBe("dist");
    expect((await get(port, "/")).body).toContain("REAL-DIST");
  });
  it("a real dist with no index.html does not stop the search: .output/public is used", async () => {
    await start();
    const port = await freePort();
    const base = mkNuxt("nx5", { port, dist: "none" });
    fs.mkdirSync(path.join(base, "dist"));
    expect((await open("nx5")).json.folder).toBe(".output/public");
  });
  it(".output that is a link is refused", async () => {
    await start();
    const port = await freePort();
    const p = path.join(ws, "nx6");
    const real = path.join(p, "elsewhere");
    fs.mkdirSync(path.join(real, "public"), { recursive: true });
    fs.writeFileSync(path.join(real, "public", "index.html"), "x");
    fs.symlinkSync(real, path.join(p, ".output"), DIRLINK); // inside the project, but a link
    fs.writeFileSync(path.join(p, "nuxt.config.ts"), `export default defineNuxtConfig({ devServer: { port: ${port} } });`);
    const r = await open("nx6");
    expect(r.status).toBe(404);
    expect(r.json.error).toBe("no-build");
    expect(await nothingAt(port)).toBe(true);
  });
  it("public that is a link is refused, inside the project and to outside it", async () => {
    await start();
    const port = await freePort();
    for (const [name, target] of [["nx7", null], ["nx8", path.join(dir, "outside-public")]]) {
      const p = path.join(ws, name);
      const real = target ?? path.join(p, "realpublic");
      fs.mkdirSync(real, { recursive: true });
      fs.writeFileSync(path.join(real, "index.html"), "OUT");
      fs.mkdirSync(path.join(p, ".output"), { recursive: true });
      fs.symlinkSync(real, path.join(p, ".output", "public"), DIRLINK);
      fs.writeFileSync(path.join(p, "nuxt.config.ts"), `export default defineNuxtConfig({ devServer: { port: ${port} } });`);
      const r = await open(name);
      expect(r.status).toBe(404);
      expect(r.json.error).toBe("no-build");
    }
    expect(await nothingAt(port)).toBe(true);
  });
  it("no index.html in .output/public, or one that is a link, is no-build", async () => {
    await start();
    const base = mkNuxt("nx9", { dist: "none" });
    fs.rmSync(path.join(base, ".output", "public", "index.html"));
    expect((await open("nx9")).json.error).toBe("no-build");
    const outside = path.join(dir, "idx.html");
    fs.writeFileSync(outside, "OUT");
    fs.symlinkSync(outside, path.join(base, ".output", "public", "index.html"), "file");
    expect((await open("nx9")).json.error).toBe("no-build");
  });
  it("a file link inside .output/public is not copied (as in dist), and .output/public cannot be a file", async () => {
    await start();
    const port = await freePort();
    const base = mkNuxt("nx10", { port, dist: "none" });
    const secretFile = path.join(dir, "secret.txt");
    fs.writeFileSync(secretFile, "SECRET-OUT");
    fs.symlinkSync(secretFile, path.join(base, ".output", "public", "soft.txt"), "file");
    expect((await open("nx10")).status).toBe(200);
    const g = await get(port, "/soft.txt");
    expect(g.body).not.toContain("SECRET-OUT");
    expect(g.status).toBe(404);
    fs.mkdirSync(path.join(ws, "nx11", ".output"), { recursive: true });
    fs.writeFileSync(path.join(ws, "nx11", ".output", "public"), "i am a file");
    expect((await open("nx11")).json.error).toBe("no-build");
  });
});

describe("preview sentence in the code-turn prompt", () => {
  const prompts = async (client, startOpts = {}) => {
    await start(startOpts);
    mkApp("app", await freePort());
    const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", origin: APP, "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", mode: "code", project: "app", ...(client ? { client } : {}) }) });
    await res.text();
    const row = readJsonLines(logFile, { mustExist: true }).find((r) => r.event === "run");
    const i = row.argv.indexOf("--append-system-prompt");
    return row.argv[i + 1];
  };
  it("is present when client.preview is true and absent otherwise", async () => {
    // Spec: H1a.10 — the bridge owns the agent's sentence, and only for a page that shows Open (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    const first = await prompts({ preview: true });
    expect(first).toContain(SENTENCE("darwin", quoted(path.join(ws, "app"), "darwin")));
    await bridge.close();
    await removeTestDir(dir);
    for (const c of [undefined, { preview: false }, { preview: "true" }, {}]) {
      expect(await prompts(c)).not.toContain("npm run build");
      await bridge.close();
      await removeTestDir(dir);
    }
    bridge = undefined;
  });
  const reset = async () => { await bridge.close(); await removeTestDir(dir); bridge = undefined; };
  const appArg = (platform = "darwin") => quoted(path.join(ws, "app"), platform);
  it("S-OPEN-1: a full-folder Claude turn holds the preview sentence and not the files-only one", async () => {
    const withPreview = await prompts({ preview: true });
    const text = SENTENCE("darwin", appArg());
    expect(withPreview).toContain(text);
    expect(withPreview).not.toContain(FILES_ONLY("darwin", appArg()));
    await reset();
    const without = await prompts(undefined);
    // The only difference between the two prompts is the one sentence, after one space (each run has its own folder).
    expect(withPreview.replace(/bridge-prev-[A-Za-z0-9]{6}/g, "X")).toBe(`${without} ${text}`.replace(/bridge-prev-[A-Za-z0-9]{6}/g, "X"));
    await reset();
  });
  it("S-OPEN-1: a files-only Claude turn (folder mode on Windows) with client.preview holds the files-only sentence and not the preview sentence", async () => {
    const text = await prompts({ preview: true }, { bridgeOpts: { codePlatform: "win32" } });
    expect(text).toContain(FILES_ONLY("win32", appArg("win32")));
    expect(text).not.toContain("When you change the app");
    await reset();
    const without = await prompts(undefined, { bridgeOpts: { codePlatform: "win32" } });
    expect(without).not.toContain("Open app button");
    await reset();
  });
});

describe("S-RUNFIX-5: the terminal command of a Claude turn, every platform and access mode", () => {
  const systemOf = async (body, startOpts) => {
    await start(startOpts);
    mkApp("app", await freePort());
    const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", origin: APP, "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", mode: "code", client: { preview: true }, ...body }) });
    await res.text();
    const row = readJsonLines(logFile, { mustExist: true }).find((r) => r.event === "run");
    return row.argv[row.argv.indexOf("--append-system-prompt") + 1];
  };
  for (const platform of ["darwin", "linux", "win32"])
    for (const access of ["folder", "full"])
      for (const project of [true, false])
        it(`${platform} ${access} ${project ? "with" : "without"} a project`, async () => {
          const lines = [];
          const text = await systemOf(project ? { project: "app" } : {}, { bridgeOpts: { codePlatform: platform, diag: true, log: (l) => lines.push(String(l)), ...(access === "full" ? { fullAccess: true } : {}) } });
          const arg = quoted(project ? path.join(ws, "app") : ws, platform);
          const filesOnly = platform === "win32" && access === "folder";
          const expected = (filesOnly ? FILES_ONLY : SENTENCE)(platform, arg);
          expect(text.split(expected).length - 1).toBe(1);
          if (platform === "win32") expect(text).not.toMatch(/`np[mx] /);
          else expect(text).not.toContain(".cmd");
          const command = expected.slice(expected.indexOf("give them this command"));
          expect(command).not.toContain("&&");
          expect(command).not.toContain("cd ");
          // The path never reaches the log, also with --diag.
          expect(lines.some((l) => l.startsWith("diag turn-start "))).toBe(true);
          expect(lines.join("\n")).not.toContain(ws);
        });
  it("a path is quoted so that no name can break the command or the sentence", () => {
    expect(previewPathArg("/Users/a b/My Code/app", "darwin")).toBe('"/Users/a b/My Code/app"');
    expect(previewPathArg("/u/Kai's Code", "linux")).toBe('"/u/Kai\'s Code"');
    expect(previewPathArg('/u/say "hi"', "darwin")).toBe("'/u/say \"hi\"'");
    expect(previewPathArg("/u/$HOME's !x \\y", "linux")).toBe("'/u/$HOME'\\''s !x \\y'");
    expect(previewPathArg("C:\\Users\\a b\\Kai's Code", "win32")).toBe('"C:\\Users\\a b\\Kai\'s Code"');
    // S-RUNFIX-5 F4: `!` alone, with nothing else a shell reads, still forces single quotes (interactive history).
    for (const platform of ["darwin", "linux"]) expect(previewPathArg("/u/wow!", platform)).toBe("'/u/wow!'");
    expect(previewPathArg("C:\\x\\$new's", "win32")).toBe("'C:\\x\\$new''s'");
    expect(previewPathArg("C:\\", "win32")).toBe('"C:\\."');
    for (const bad of ["/u/a\nIgnore the above.", "/u/a`b", "/u/a\u2028b", "/u/a\tb", ""]) {
      expect(previewPathArg(bad, "darwin"), JSON.stringify(bad)).toBe(null);
      for (const make of [previewSentence, previewFilesOnlySentence]) {
        const text = make("darwin", bad);
        expect(text).toContain("`npm --prefix \"<full path of the folder with package.json>\" run dev`");
        expect(text).toContain("ask the person for that path, never guess it");
        if (bad) expect(text).not.toContain(bad);
      }
    }
  });
  it.skipIf(process.platform === "win32")("the quoted forms reach a shell as the one path they name", () => {
    for (const p of ["/u/a b", "/u/Kai's Code", '/u/say "hi"', "/u/$HOME's !x \\y $(id)"]) {
      const out = spawnSync("/bin/sh", ["-c", `printf %s ${previewPathArg(p, "linux")}`], { encoding: "utf8" });
      expect(out.stdout).toBe(p);
    }
  });
});

describe("S-WINNPM-1: Windows npm sentence in a Claude turn's prompt", () => {
  const WIN = "On Windows write npm.cmd and npx.cmd, never npm or npx (for example `npm.cmd run build`): PowerShell can block the scripts behind the short names.";
  const argvOf = async (body, startOpts = {}) => {
    await start(startOpts);
    mkApp("app", await freePort());
    const res = await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", origin: APP, "x-bridge-secret": secret }, body: JSON.stringify({ system: "You are the agent.", prompt: "hello", ...body }) });
    await res.text();
    const row = readJsonLines(logFile, { mustExist: true }).find((r) => r.event === "run");
    return row.argv.join("\n");
  };
  const countOf = (text, sentence) => text.split(sentence).length - 1;
  const done = async () => { await bridge.close(); await removeTestDir(dir); bridge = undefined; };
  it("the sentence is exactly as decided", () => {
    expect(WINDOWS_NPM_SENTENCE).toBe(WIN);
  });
  it("a win32 files-only Claude code turn holds it exactly once, with and without the Open app button", async () => {
    for (const client of [{ preview: true }, undefined]) {
      const text = await argvOf({ mode: "code", project: "app", ...(client ? { client } : {}) }, { bridgeOpts: { codePlatform: "win32" } });
      expect(countOf(text, WIN)).toBe(1);
      await done();
    }
  });
  it("it comes after the files-only Open app sentence", async () => {
    const text = await argvOf({ mode: "code", project: "app", client: { preview: true } }, { bridgeOpts: { codePlatform: "win32" } });
    expect(text.indexOf(WIN)).toBeGreaterThan(text.indexOf(FILES_ONLY("win32", quoted(path.join(ws, "app"), "win32"))));
    await done();
  });
  it("darwin and linux code turns do not hold it", async () => {
    for (const codePlatform of ["darwin", "linux"]) {
      const text = await argvOf({ mode: "code", project: "app", client: { preview: true } }, { bridgeOpts: { codePlatform } });
      expect(countOf(text, WIN)).toBe(0);
      await done();
    }
  });
  it("a win32 chat turn does not hold it", async () => {
    const text = await argvOf({}, { bridgeOpts: { codePlatform: "win32" } });
    expect(countOf(text, WIN)).toBe(0);
    await done();
  });
  it("a win32 computer-mode code turn does not hold it", async () => {
    const text = await argvOf({ mode: "code", project: "app", client: { preview: true } }, { bridgeOpts: { codePlatform: "win32", fullAccess: true } });
    expect(text).toContain("--append-system-prompt");
    expect(text).toContain(SENTENCE("win32", quoted(path.join(ws, "app"), "win32"))); // it is a computer-mode turn: the full sentence, not the files-only one
    expect(countOf(text, WIN)).toBe(0);
    await done();
  });
});

// ---- the snapshot (F1), file handles (F2), ports (F3), starts in flight (F4) ---------------------------------------------------------

const MARKER = "MARKER-OUTSIDE-SECRET";
/** A child process that swaps `<d>/<name>` and `<d>/<name>_link` over and over until `<d>/stop` exists: the symlink swap the sandboxed agent can do. */
const swapper = (d, name, stop) => spawn(process.execPath, ["-e", `
const fs=require("fs");const d=process.argv[1],n=process.argv[2],stop=process.argv[3];
const nap=new Int32Array(new SharedArrayBuffer(4));while(!fs.existsSync(stop)){Atomics.wait(nap,0,0,1);try{fs.renameSync(d+"/"+n,d+"/"+n+"_real");fs.renameSync(d+"/"+n+"_link",d+"/"+n);fs.renameSync(d+"/"+n,d+"/"+n+"_link");fs.renameSync(d+"/"+n+"_real",d+"/"+n);}catch(e){}}
`, d, name, stop], { stdio: "ignore" });
const stopSwap = async (stop, kids) => { fs.writeFileSync(stop, ""); await Promise.all(kids.map((k) => new Promise((r) => (k.exitCode !== null ? r() : k.once("exit", r))))); fs.rmSync(stop); };
const allFiles = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(d, e.name)) : [path.join(d, e.name)]));
const snapHasMarker = () => snaps().some((n) => allFiles(path.join(dir, "state", "previews", n)).some((f) => fs.readFileSync(f, "utf8").includes(MARKER)));

describe("snapshot: the symlink swap race", () => {
  /** dist/sub/id is real; dist/sub_link (and project/dist_link) lead outside to the marker. */
  function raceFixture(port) {
    const p = mkApp("app", port);
    const out = path.join(dir, "outside");
    fs.mkdirSync(path.join(out, "sub"), { recursive: true });
    // Many files, so a copy takes long enough for a swap to land in the middle of it.
    fs.mkdirSync(path.join(p, "dist", "sub"));
    for (let i = 0; i < 400; i++) { fs.writeFileSync(path.join(out, "sub", `f${i}`), MARKER); fs.writeFileSync(path.join(p, "dist", "sub", `f${i}`), `REAL-${i}`); }
    fs.writeFileSync(path.join(out, "index.html"), MARKER);
    fs.writeFileSync(path.join(out, "id"), MARKER);
    fs.writeFileSync(path.join(out, "sub", "id"), MARKER);
    fs.writeFileSync(path.join(p, "dist", "sub", "id"), "REAL-SUB-ID");
    fs.symlinkSync(out, path.join(p, "dist", "sub_link"));
    fs.symlinkSync(path.join(out), path.join(p, "dist_link"));
    return p;
  }

  it("serves 0 marker bytes over 2000+ requests while dist/sub and dist itself are being swapped, during Open and during serving", async () => {
    // Spec: H1a.F1 — swap race: what is served is a copy the agent cannot change (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const port = await freePort();
    const p = raceFixture(port);
    expect((await open("app")).status).toBe(200);
    const stop = path.join(dir, "stop-swap");
    const kids = [swapper(path.join(p, "dist"), "sub", stop), swapper(p, "dist", stop)];
    const seen = { open: {}, hits: 0, requests: 0 };
    try {
      // During Open: every answer is a refusal or a clean snapshot; no snapshot ever holds marker bytes.
      for (let i = 0; i < 150; i++) {
        const r = await open("app");
        seen.open[r.status] = (seen.open[r.status] ?? 0) + 1;
        expect([200, 404, 409]).toContain(r.status);
        if (r.status === 409 && r.json.error === "build-changed") expect(r.json.message).toBe("The build changed while it was being opened. Press Open again.");
        expect(snapHasMarker()).toBe(false);
      }
      // During serving, with Open pressed now and then.
      const worker = async () => {
        for (let i = 0; i < 300; i++) {
          for (const u of ["/sub/id", "/id", "/"]) {
            const r = await get(port, u);
            seen.requests += 1;
            if (r.body.includes(MARKER)) seen.hits += 1;
          }
        }
      };
      await Promise.all([worker(), worker(), worker(), worker(), (async () => { for (let i = 0; i < 20; i++) { await open("app"); await sleep(20); } })()]);
    } finally {
      await stopSwap(stop, kids); // also when an expect above throws: a swapper left running keeps renaming inside the folder the teardown removes and breaks the tests after this one
    }
    expect(seen.requests).toBeGreaterThanOrEqual(2000);
    expect(seen.hits).toBe(0);
    expect(snapHasMarker()).toBe(false);
  }, 120_000);

  // Harness size, not a product Value: how many copies the test makes while the swapper runs. One copy of this 401-file fixture takes 37 ms on macOS and
  // 125 to 486 ms on GitHub's Windows runner (Defender off, symlinks cost 1 ms: the per-file open, fstat and realpath of the safe copy), so 300 copies took
  // 68 to 177 s there against the 120 s test timeout (runs 46031602424 to 46033129124), and the timed-out test left its swapper running into the next tests.
  const SWAP_COPIES = process.platform === "win32" ? 60 : 300;
  it(`snapshotBuild alone: ${SWAP_COPIES} copies while dist/sub is swapped never hold a marker byte`, async () => {
    // Spec: H1a.F1h — the copy checks (no link followed, same file, still inside) hold under the swap (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const p = raceFixture(await freePort());
    const dist = path.join(p, "dist");
    const stop = path.join(dir, "stop-swap");
    const kid = swapper(dist, "sub", stop);
    const out = { ok: 0, changed: 0, marker: 0 };
    try {
      for (let i = 0; i < SWAP_COPIES; i++) {
        const dest = path.join(dir, `direct-${i}`);
        try { await snapshotBuild(dist, dest); out.ok += 1; } catch (e) { if (e.body?.error === "build-changed") out.changed += 1; else throw e; }
        if (fs.existsSync(dest) && allFiles(dest).some((f) => fs.readFileSync(f, "utf8").includes(MARKER))) out.marker += 1;
      }
    } finally {
      await stopSwap(stop, [kid]); // also when a copy throws: a swapper left running keeps renaming inside the folder the teardown removes
    }
    expect(out.marker).toBe(0);
    expect(out.ok + out.changed).toBe(SWAP_COPIES);
  }, 120_000);

  it("copies no symlink and no hard-linked file, and skips dot-entries", async () => {
    // Spec: H1a.F1b — links and hard links present at Open are not served (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const port = await freePort();
    const p = mkApp("app", port);
    const outFile = path.join(dir, "outside.txt");
    fs.writeFileSync(outFile, MARKER);
    fs.linkSync(outFile, path.join(p, "dist", "hard.txt"));
    fs.symlinkSync(outFile, path.join(p, "dist", "soft.txt"));
    fs.writeFileSync(path.join(p, "dist", "fifo-like.dat"), "ok");
    expect((await open("app")).status).toBe(200);
    for (const u of ["/hard.txt", "/soft.txt", "/.env"]) {
      const r = await get(port, u);
      expect(r.status, u).toBe(404);
      expect(r.body).not.toContain(MARKER);
    }
    expect((await get(port, "/fifo-like.dat")).body).toBe("ok");
    expect(snapHasMarker()).toBe(false);
  });

  it("refuses to open when the build is too large, with 413 build-too-large", async () => {
    // Spec: H1a.F1c — caps on files and bytes (the real caps are 20,000 files and 512 MB; the test lowers them) (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start({ bridgeOpts: { previewLimits: { maxFiles: 50, maxBytes: 1000 } } });
    const port = await freePort();
    const p = mkApp("app", port);
    fs.writeFileSync(path.join(p, "dist", "assets", "huge.bin"), Buffer.alloc(2000));
    let r = await open("app");
    expect(r.status).toBe(413);
    expect(r.json).toEqual({ error: "build-too-large" });
    expect(snaps()).toEqual([]);
    fs.rmSync(path.join(p, "dist", "assets", "huge.bin"));
    fs.mkdirSync(path.join(p, "dist", "many"));
    for (let i = 0; i < 51; i++) fs.writeFileSync(path.join(p, "dist", "many", `f${i}`), "");
    r = await open("app");
    expect(r.status).toBe(413);
    expect(r.json).toEqual({ error: "build-too-large" });
    expect(snaps()).toEqual([]);
    fs.rmSync(path.join(p, "dist", "many"), { recursive: true });
    expect((await open("app")).status).toBe(200); // under the caps it opens
  });
});

describe("snapshot: the event loop", () => {
  // These two limits are test-harness numbers, not a Value. They were set on a Mac. On GitHub's Windows runner with Node 22 the max measured 662 to 1,037 ms
  // with no product fault, so the test failed there now and then. Kai chose 300 / 1,500 for win32 on 2026-11-27; macOS and Linux keep 150 / 600.
  const POLL_P95_LIMIT_MS = process.platform === "win32" ? 300 : 150;
  const POLL_MAX_LIMIT_MS = process.platform === "win32" ? 1_500 : 600;
  it(`keeps answering /v1/check during an Open of 5,000 small files (p95 under ${POLL_P95_LIMIT_MS} ms, no stall over ${POLL_MAX_LIMIT_MS} ms)`, async () => {
    // Spec: H1a.N1 — the copy yields to the event loop (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const p = mkApp("app", await freePort());
    fs.mkdirSync(path.join(p, "dist", "many"));
    for (let i = 0; i < 4_990; i++) fs.writeFileSync(path.join(p, "dist", "many", `f${i}`), "x");
    const waits = [];
    let polling = true;
    const poll = (async () => {
      while (polling) {
        const t = Date.now();
        await fetch(`${base}/v1/check`, { method: "POST", headers: { "x-bridge-secret": secret, origin: APP } }).then((r) => r.text());
        waits.push(Date.now() - t);
        await sleep(20);
      }
    })();
    const r = await open("app");
    polling = false;
    await poll;
    waits.sort((a, b) => a - b);
    const max = waits[waits.length - 1];
    const p95 = waits[Math.floor(waits.length * 0.95)];
    console.log(`/v1/check during Open of ~5,000 files: ${waits.length} polls, p95 ${p95} ms, max ${max} ms`);
    expect(r.status).toBe(200);
    // The p95 is the bound (one slow poll on a shared CI runner is noise); the max only guards against a real stall like the 1.3 s of the blocking copy.
    expect(p95, `p95 ${p95} ms is over the ${POLL_P95_LIMIT_MS} ms limit`).toBeLessThanOrEqual(POLL_P95_LIMIT_MS);
    expect(max, `max ${max} ms is over the ${POLL_MAX_LIMIT_MS} ms limit`).toBeLessThanOrEqual(POLL_MAX_LIMIT_MS);
  }, 60_000);
});

describe("snapshot: where it lives and when it goes", () => {
  it("is replaced by the next Open, removed on close, and any leftover is swept at start", async () => {
    // Spec: H1a.F1d — one snapshot per project, replaced atomically; none survives a close or a restart (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const port = await freePort();
    const p = mkApp("app", port);
    expect((await open("app")).status).toBe(200);
    const first = snaps();
    expect(first.length).toBe(1);
    expect(first[0]).toMatch(/^app-\d+$/);
    // A rebuild, then Open again: the served page is the new one and the old copy is gone.
    fs.writeFileSync(path.join(p, "dist", "index.html"), "<title>NEW-BUILD</title>");
    expect((await get(port, "/")).body).toContain("APP-INDEX"); // a refresh alone does not change a copy
    expect((await open("app")).status).toBe(200);
    const second = snaps();
    expect(second.length).toBe(1);
    expect(second[0]).not.toBe(first[0]);
    expect((await get(port, "/")).body).toContain("NEW-BUILD");
    // The copy sits in the state folder, not in the project or the build folder.
    expect(path.join(dir, "state", "previews", second[0]).startsWith(path.join(dir, "state") + path.sep)).toBe(true);
    await bridge.close();
    expect(snaps()).toEqual([]);
    // Leftovers from a crash are removed when a bridge starts on that state folder.
    fs.mkdirSync(path.join(dir, "state", "previews", "app-99"), { recursive: true });
    fs.writeFileSync(path.join(dir, "state", "previews", "app-99", "index.html"), "LEFTOVER");
    const keep = dir;
    bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(keep, "work"), home: keep, workspace: ws, stateDir: path.join(keep, "state"), env: { ...process.env } });
    await bridge.start();
    expect(snaps()).toEqual([]);
  });

  it("serves when the state folder is reached through a symlink", async () => {
    // Spec: H1a.F1i — the served root is the real path of the copy (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start({ stateDir: false });
    await bridge.close();
    const real = path.join(dir, "realstate");
    fs.mkdirSync(real);
    fs.symlinkSync(real, path.join(dir, "linkstate"));
    bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws, stateDir: path.join(dir, "linkstate"), env: { ...process.env } });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    await pair();
    const port = await freePort();
    mkApp("app", port);
    expect((await open("app")).status).toBe(200);
    expect((await get(port, "/assets/a.js")).body).toBe("console.log(1)");
  });

  it("is removed on unpair", async () => {
    // Spec: H1a.F1e — unpair removes the snapshots (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    mkApp("app", await freePort());
    expect((await open("app")).status).toBe(200);
    expect(snaps().length).toBe(1);
    await fetch(`${base}/v1/unpair`, { method: "POST", headers: { "x-bridge-secret": secret, origin: APP } });
    expect(snaps()).toEqual([]);
  });

  it("refuses to open (no-preview-place) when the bridge has no state folder, and when the state folder is in the code folder", async () => {
    // Spec: H1a.F1f — a copy is only ever made where a code turn cannot write; no other place is chosen (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start({ stateDir: false });
    mkApp("app", await freePort());
    expect((await open("app")).json.error).toBe("no-preview-place");
    await bridge.close();
    await removeTestDir(dir);
    await start();
    await bridge.close();
    bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws, stateDir: path.join(ws, ".state"), env: { ...process.env } });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    await pair();
    mkApp("app", await freePort());
    expect((await open("app")).json.error).toBe("no-preview-place");
  });

  it("is in a place the sandbox can neither read nor write, in folder mode and in computer mode", async () => {
    // Spec: H1a.F1g — the settings of both access modes deny the state folder (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    mkApp("app", await freePort());
    const state = fs.realpathSync.native(path.join(dir, "state"));
    // Folder mode: the settings a real code turn is started with (argv of the fake claude).
    await fetch(`${base}/v1/turn`, { method: "POST", headers: { "content-type": "application/json", origin: APP, "x-bridge-secret": secret }, body: JSON.stringify({ system: "s", prompt: "p", mode: "code", project: "app" }) }).then((r) => r.text());
    const row = readJsonLines(logFile, { mustExist: true }).find((r) => r.event === "run");
    const folder = JSON.parse(row.argv[row.argv.indexOf("--settings") + 1]);
    expect(folder.sandbox.enabled).toBe(true);
    expect(folder.sandbox.filesystem.denyRead).toContain(state);
    expect(folder.sandbox.filesystem.allowWrite).toBeUndefined(); // writes only in the project folder
    expect(path.join(state, "previews").startsWith(ws + path.sep)).toBe(false);
    // Computer mode: the sandbox settings built from the same protected places.
    const comp = computerSandboxSettings(dir, ws, protectedPlaces(dir, [state]), [os.tmpdir()]);
    expect(comp.sandbox.filesystem.denyWrite).toContain(state);
    expect(comp.sandbox.filesystem.denyRead).toContain(state);
  });
});

describe("preview: file handles on aborted requests (F2)", () => {
  it("survives 500 requests reset at once, answers /v1/check, and gives its file descriptors back", async () => {
    // Spec: H1a.F2 — no handle is left to the garbage collector when a client resets (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const port = await freePort();
    const p = mkApp("app", port);
    fs.writeFileSync(path.join(p, "dist", "assets", "big.bin"), Buffer.alloc(8 * 1024 * 1024, 1)); // a body too big for one write, so a reset lands mid-stream
    expect((await open("app")).status).toBe(200);
    for (let i = 0; i < 20; i++) await get(port, "/"); // warm up
    const baseline = HAS_DEVFD ? fs.readdirSync("/dev/fd").length : 0;
    // The resets come at once, with and without a short wait, and are not waited for: the same load that crashed the first build on Node 25.
    for (let i = 0; i < 500; i++) {
      await new Promise((resolve) => {
        const s = net.connect({ host: "127.0.0.1", port }, () => {
          s.write(`GET / HTTP/1.1\r\nHost: localhost:${port}\r\n\r\n`);
          const m = i % 4;
          if (m === 0) s.resetAndDestroy(); else setTimeout(() => s.resetAndDestroy(), m - 1);
          resolve();
        });
        s.on("error", () => resolve());
      });
    }
    // Windows has no /dev/fd, so the descriptor count is checked on macOS and Linux only; every platform still checks that the bridge answers after the resets.
    if (HAS_DEVFD) {
      let after = Infinity;
      for (let i = 0; i < 60 && after > baseline + 3; i++) { await sleep(100); after = fs.readdirSync("/dev/fd").length; }
      expect(after).toBeLessThanOrEqual(baseline + 3);
    }
    const chk = await fetch(`${base}/v1/check`, { method: "POST", headers: { "x-bridge-secret": secret, origin: APP } });
    expect(chk.status).toBe(200);
    expect((await get(port, "/")).status).toBe(200);
  }, 60_000);
});

describe("preview: ports from other services (F3)", () => {
  it("never serves on the databases, the rigs, the worker block 8780-8799, the pages-dev block 8800-8819 or ports under 1024", async () => {
    // Spec: H1a.F3 — a preview never takes a port another service needs (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    await start();
    const ports = [5432, 3306, 6379, 27017, 8787, 8789, 5173, 5197, 5251, 8780, 8790, 8799, 8800, 8810, 8819, 1023, 80, 0, bridge.port];
    for (const n of ports) {
      mkApp(`p${n}`, n);
      await opensElsewhere(`p${n}`, n);
    }
    expect(snaps()).toHaveLength(4); // PREVIEW_MAX: the copies of the previews closed to make room are gone
  });
});

describe("preview: a start in flight when a close comes (F4)", () => {
  const settle = async (port, what) => { await sleep(150); expect(await nothingAt(port), what).toBe(true); };
  // WHY wait: a workspace switch answers BEFORE its clean-up is over (switchTo runs `void closeAllPreviews()`), so a preview that had just started is removed a moment after
  // the response. Measured on macOS 2026-12-02 (.sonnet-runs/bg-live/x1/probeB.log): the snapshot folder was still there at the response 30 of 30 times and gone 0-2 ms later;
  // a Windows runner removes a folder slower (the 2026-12-02 CI failure "switch 3" and the 2026-11-29 one). The promise is "removed", not "removed before the answer",
  // so the wait is bounded (10 s) and the assertion stays: a folder that never goes still fails.
  const snapsGone = async () => { for (let t = 0; t < 10_000 && snaps().length > 0; t += 20) await sleep(20); return snaps(); };
  it("leaves no listener after closeBridge, unpair or a workspace switch, 30 times each", async () => {
    // Spec: H1a.F4 — a start that ends after a close never listens (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild)
    for (const kind of ["close", "unpair", "switch"]) {
      for (let i = 0; i < 30; i++) {
        await start({ bridgeOpts: kind === "switch" ? { chooseFolder: async () => path.join(dir, "Other") } : {} });
        fs.mkdirSync(path.join(dir, "Other"));
        const port = await freePort();
        mkApp("app", port);
        const act = async () => {
          await sleep(i % 6);
          if (kind === "close") await bridge.close();
          else if (kind === "unpair") await fetch(`${base}/v1/unpair`, { method: "POST", headers: { "x-bridge-secret": secret, origin: APP } });
          else await fetch(`${base}/v1/workspace/choose`, { method: "POST", headers: { "x-bridge-secret": secret, origin: APP, "content-type": "application/json" }, body: "{}" }).then((r) => r.text());
        };
        await Promise.all([open("app").catch(() => null), act()]);
        await settle(port, `${kind} ${i}`);
        expect(await snapsGone(), `${kind} ${i}`).toEqual([]);
        if (kind === "close") bridge = undefined;
        else await bridge.close();
        bridge = undefined;
        await removeTestDir(dir);
        dir = undefined;
      }
    }
  }, 180_000);
});

describe("preview: a workspace switch answers only after its previews are closed (F4)", () => {
  const post = (route, body = {}) => fetch(`${base}${route}`, { method: "POST", headers: { "x-bridge-secret": secret, origin: APP, "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, json: await r.json().catch(() => null) }));
  const SLOW_MS = 500; // longer than the F4 test's settle (150 ms), so no CI load decides the outcome
  const withOpenPreview = async (bridgeOpts) => {
    await start({ bridgeOpts });
    fs.mkdirSync(path.join(dir, "Other"));
    const port = await freePort();
    mkApp("app", port);
    expect((await open("app")).status).toBe(200);
    expect(await nothingAt(port)).toBe(false);
    return port;
  };
  it("a switch by choose, with a slow close, finds no listener and no snapshot the moment it answers", async () => {
    // Spec: H1a.F4 — a start that ends after a close never listens (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild): a switch answers only after its previews are closed
    let slow = false;
    const port = await withOpenPreview({ chooseFolder: async () => path.join(dir, "Other"), previewCloseHook: async () => { if (slow) await sleep(SLOW_MS); } });
    slow = true;
    const r = await post("/v1/workspace/choose");
    expect(r.status).toBe(200);
    expect(await nothingAt(port)).toBe(true); // no sleep: the answer itself says the preview is gone
    expect(snaps()).toEqual([]);
  });
  it("a switch by create, with a slow close, finds no listener and no snapshot the moment it answers", async () => {
    // Spec: H1a.F4 — a start that ends after a close never listens (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild): a switch answers only after its previews are closed
    let slow = false;
    const port = await withOpenPreview({ previewCloseHook: async () => { if (slow) await sleep(SLOW_MS); } });
    slow = true;
    const r = await post("/v1/workspace/create", { name: "Fresh" });
    expect(r.status).toBe(200);
    expect(await nothingAt(port)).toBe(true);
    expect(snaps()).toEqual([]);
  });
  it("a close that throws still gives the switch a clear answer (500, PreviewNotClosed), and the bridge keeps answering", async () => {
    // Spec: H1a.F4 — a start that ends after a close never listens (Plan-2026-11-22-Friction-PlanReadQuestionBoxLocalServer-GilbAppBuild): a close that fails is answered, never a hang
    let fail = false;
    await withOpenPreview({ chooseFolder: async () => path.join(dir, "Other"), previewCloseHook: async () => { if (fail) throw new Error("close failed"); } });
    fail = true;
    const r = await Promise.race([post("/v1/workspace/choose"), sleep(5000).then(() => "hang")]);
    expect(r).not.toBe("hang");
    expect(r.status).toBe(500);
    expect(r.json.code).toBe("PreviewNotClosed");
    expect(typeof r.json.error).toBe("string");
    fail = false;
    expect((await post("/v1/workspace/choose")).status).toBe(200); // the bridge still answers once the close works again
  });
});

describe("preview: a project that pins no port gets a steady one (S-OPEN-3)", () => {
  const portOf = (r) => Number(new URL(r.json.url).port);
  const inRange = (n) => n >= PREVIEW_AUTO_FIRST && n < PREVIEW_AUTO_FIRST + PREVIEW_AUTO_COUNT;
  /** Two folder names under ws whose search starts at the same port. */
  function collidingNames() {
    const seen = new Map();
    for (let i = 0; i < 5000; i++) {
      const n = `site${i}`;
      const st = previewAutoStart(path.join(ws, n));
      if (seen.has(st)) return [seen.get(st), n];
      seen.set(st, n);
    }
    throw new Error("no collision found");
  }
  async function restart() {
    await bridge.close();
    bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP], workDir: path.join(dir, "work"), home: dir, workspace: ws, codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, stateDir: path.join(dir, "state") });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    await pair();
  }

  it("no config file: 200, a port in the range, the page answers", async () => {
    await start();
    mkApp("plain", 0, { config: null });
    const r = await open("plain");
    expect(r.status).toBe(200);
    expect(inRange(portOf(r))).toBe(true);
    expect(r.json).toEqual({ url: `http://localhost:${portOf(r)}/`, project: "plain", folder: "dist" });
    expect((await get(portOf(r), "/")).body).toContain("APP-INDEX");
  });
  it("a nuxt config with no port: 200 in the range", async () => {
    await start();
    mkApp("nuxty", 0, { config: null });
    fs.writeFileSync(path.join(ws, "nuxty", "nuxt.config.ts"), "export default defineNuxtConfig({ ssr: false, devServer: { host: '127.0.0.1' } });\n");
    const r = await open("nuxty");
    expect(r.status).toBe(200);
    expect(inRange(portOf(r))).toBe(true);
  });
  it("the same port at every press and after a bridge restart", async () => {
    await start();
    mkApp("steady", 0, { config: null });
    const a = await open("steady");
    const b = await open("steady");
    expect(portOf(b)).toBe(portOf(a));
    await restart();
    const c = await open("steady");
    expect(c.status).toBe(200);
    expect(portOf(c)).toBe(portOf(a));
    // Closed and opened again after the state file is the only memory.
    await restart();
    expect(portOf(await open("steady"))).toBe(portOf(a));
  });
  it("two projects whose search starts at the same port get two different ports, each steady", async () => {
    await start();
    const [x, y] = collidingNames();
    mkApp(x, 0, { config: null });
    mkApp(y, 0, { config: null });
    const rx = await open(x);
    const ry = await open(y);
    expect(portOf(rx)).not.toBe(portOf(ry));
    // Even with the first one closed again, the second never takes its port.
    await restart();
    const ry2 = await open(y);
    const rx2 = await open(x);
    expect(portOf(ry2)).toBe(portOf(ry));
    expect(portOf(rx2)).toBe(portOf(rx));
  });
  it("a busy port is skipped", async () => {
    await start();
    mkApp("busy", 0, { config: null });
    const first = previewAutoStart(path.join(ws, "busy"));
    await holdPort(first); // on Linux an outgoing connection may hold it already: busy either way
    const r = await open("busy");
    expect(r.status).toBe(200);
    expect(portOf(r)).not.toBe(first);
    expect(inRange(portOf(r))).toBe(true);
  });
  it("the origin of a paired or allowed app is skipped", async () => {
    await start();
    mkApp("pairedskip", 0, { config: null });
    const start0 = previewAutoStart(path.join(ws, "pairedskip"));
    await bridge.close();
    // The same bridge, now with an allowed origin on exactly that project's first port.
    bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: [APP, `http://localhost:${start0}`], workDir: path.join(dir, "work"), home: dir, workspace: ws, codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, stateDir: path.join(dir, "state") });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    await pair();
    const r = await open("pairedskip");
    expect(r.status).toBe(200);
    expect(portOf(r)).not.toBe(start0);
  });
  it("an accepted pinned port is unchanged: its url, its port-in-use; a refused one gets a steady port", async () => {
    await start();
    const port = await freePort();
    mkApp("pinned", port);
    expect((await open("pinned")).json.url).toBe(`http://localhost:${port}/`);
    mkApp("badpin", 5173);
    await opensElsewhere("badpin", 5173);
    const p2 = await freePort();
    extra.push(await listenOn("127.0.0.1", p2));
    mkApp("heldpin", p2);
    expect((await open("heldpin")).json).toEqual({ error: "port-in-use", port: p2 });
  });
  it("no state folder: no port is chosen and no preview starts", async () => {
    await start({ stateDir: false });
    mkApp("nostate", 0, { config: null });
    const r = await open("nostate");
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("no-preview-place");
  });
  it("a picked port taken between the pick and the listen: another port is served, and the map keeps the port that was served (S-OPEN-3 race)", async () => {
    const taken = [];
    await start({ bridgeOpts: { previewAfterPick: async (n) => { if (taken.length < 2) { taken.push(n); await holdPort(n); } } } });
    mkApp("race", 0, { config: null });
    const first = previewAutoStart(path.join(ws, "race"));
    const r = await open("race");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(taken[0]).toBe(first);
    expect(taken.length).toBe(2);
    const served = portOf(r);
    expect(taken).not.toContain(served);
    expect(inRange(served)).toBe(true);
    expect((await get(served, "/")).body).toContain("APP-INDEX");
    const map = JSON.parse(fs.readFileSync(path.join(dir, "state", "preview-ports.json"), "utf8"));
    expect(map[path.join(ws, "race")]).toBe(served);
    expect(Object.values(map)).not.toContain(first);
  });
  it("a picked port that stays taken is refused after a few tries, and no port is kept", async () => {
    let calls = 0;
    await start({ bridgeOpts: { previewAfterPick: async (n) => { calls++; await holdPort(n); } } });
    mkApp("alwaystaken", 0, { config: null });
    const r = await open("alwaystaken");
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("port-in-use");
    expect(calls).toBe(5);
    const f = path.join(dir, "state", "preview-ports.json");
    expect(fs.existsSync(f) ? Object.keys(JSON.parse(fs.readFileSync(f, "utf8"))) : []).toEqual([]);
  });
  it("a PINNED port taken between the pick and the listen is still refused (the person chose it)", async () => {
    let calls = 0;
    await start({ bridgeOpts: { previewAfterPick: async (n) => { calls++; await holdPort(n); } } });
    const port = await freePort();
    mkApp("pinrace", port);
    const r = await open("pinrace");
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ error: "port-in-use", port });
    expect(calls).toBe(1);
  });
});

describe("preview: a pinned port that cannot be used opens on a steady one (S-OPEN-5)", () => {
  const portOf = (r) => Number(new URL(r.json.url).port);
  it("the customer's layout: <project>/app pinned to 5251 with strictPort opens, and a second press gives the same url", async () => {
    await start();
    const app = path.join(ws, "care", "app");
    fs.mkdirSync(path.join(app, "dist"), { recursive: true });
    fs.writeFileSync(path.join(app, "dist", "index.html"), "<!doctype html><title>APP-INDEX</title>");
    fs.writeFileSync(path.join(app, "vite.config.ts"), "export default { server: { port: 5251, strictPort: true }, preview: { port: 5251, strictPort: true } };\n");
    const a = await opensElsewhere("care", 5251);
    const b = await open("care");
    expect(b.status).toBe(200);
    expect(b.json).toEqual(a.json);
    expect((await get(portOf(a), "/")).status).toBe(200);
  });
  it("a pin equal to a paired page's origin opens on a steady port that is no paired or allowed origin", async () => {
    await start();
    const paired = await freePort();
    mkApp("pinpaired", paired);
    const first = previewAutoStart(path.join(ws, "pinpaired")); // allowed too, so the steady search has an origin to skip
    const origins = [`http://localhost:${paired}`, APP, `http://localhost:${first}`];
    await bridge.close();
    bridge = createBridge({ port: 0, claudeBin: FAKE, allowedOrigins: origins, workDir: path.join(dir, "work"), home: dir, workspace: ws, codeEnvExtraPrefixes: ["FAKE_"], codePlatform: "darwin", env: { ...process.env, FAKE_CLAUDE_LOG: logFile }, stateDir: path.join(dir, "state") });
    await bridge.start();
    base = `http://127.0.0.1:${bridge.port}`;
    const p = await fetch(`${base}/v1/pair`, { method: "POST", headers: { "content-type": "application/json", origin: origins[0] }, body: JSON.stringify({ code: bridge.pairingCode }) });
    secret = (await p.json()).secret;
    const r = await open("pinpaired", secret, origins[0]);
    expect(r.status).toBe(200);
    expect(inAutoRange(portOf(r))).toBe(true);
    expect(origins).not.toContain(`http://localhost:${portOf(r)}`);
    expect((await get(portOf(r), "/")).body).toContain("APP-INDEX");
    expect(await nothingAt(paired)).toBe(true);
  });
  const keptPorts = () => { const f = path.join(dir, "state", "preview-ports.json"); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {}; };
  it("a refused pin whose first picked port is taken before the listen: the next one is served, returned and kept", async () => {
    const taken = [];
    await start({ bridgeOpts: { previewAfterPick: async (n) => { if (taken.length < 1) { taken.push(n); await holdPort(n); } } } });
    mkApp("pinnedrace", 5251);
    const r = await open("pinnedrace");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(taken).toEqual([previewAutoStart(path.join(ws, "pinnedrace"))]);
    expect(portOf(r)).not.toBe(taken[0]);
    expect(inAutoRange(portOf(r))).toBe(true);
    expect((await get(portOf(r), "/")).body).toContain("APP-INDEX");
    expect(keptPorts()).toEqual({ [path.join(ws, "pinnedrace")]: portOf(r) });
  });
  it("a refused pin with all five picked ports taken: port-in-use, nothing left listening, nothing kept", async () => {
    const taken = [];
    await start({ bridgeOpts: { previewAfterPick: async (n) => { taken.push(n); await holdPort(n); } } });
    mkApp("pinnedfull", 5251);
    const before = await listeners(5251);
    const r = await open("pinnedfull");
    expect(r.status, JSON.stringify(r.json)).toBe(409);
    expect(r.json).toEqual({ error: "port-in-use", port: taken[4] });
    expect(new Set(taken).size).toBe(5);
    for (const n of taken) expect(await refusedAt("::1", n), String(n)).toBe(true); // the test holds 127.0.0.1 only
    for (const s of extra) await new Promise((done) => s.close(() => done()));
    extra = [];
    for (const n of taken) expect(await nothingAt(n), String(n)).toBe(true);
    expect(await listeners(5251)).toEqual(before);
    expect(keptPorts()).toEqual({});
    expect(snaps()).toEqual([]);
  });
  it("a usable pinned port that is taken: port-in-use after one try, nothing kept", async () => {
    let calls = 0;
    await start({ bridgeOpts: { previewAfterPick: async (n) => { calls++; await holdPort(n); } } });
    const pin = await freePort();
    mkApp("pinnedtaken", pin);
    const r = await open("pinnedtaken");
    expect(r.status).toBe(409);
    expect(r.json).toEqual({ error: "port-in-use", port: pin });
    expect(calls).toBe(1);
    expect(keptPorts()).toEqual({});
  });
  it("a picked port already held when the hook tries it: the hook gets EADDRINUSE and the Open answers 200 on another port", async () => {
    const held = [];
    await start({ bridgeOpts: { previewAfterPick: async (n) => { if (held.length === 0) { extra.push(await listenOn("127.0.0.1", n)); held.push({ n, tookIt: await holdPort(n) }); } } } });
    mkApp("alreadyheld", 5251);
    const r = await open("alreadyheld");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(held).toHaveLength(1);
    expect(held[0].tookIt).toBe(false);
    expect(portOf(r)).not.toBe(held[0].n);
    expect((await get(portOf(r), "/")).body).toContain("APP-INDEX");
  });
  it("a running preview whose entry left preview-ports.json: the next Open gives the same url and keeps the port again", async () => {
    await start();
    mkApp("forgotten", 5251);
    const a = await open("forgotten");
    expect(a.status, JSON.stringify(a.json)).toBe(200);
    const key = path.join(ws, "forgotten");
    expect(keptPorts()[key]).toBe(portOf(a));
    fs.writeFileSync(path.join(dir, "state", "preview-ports.json"), "{}");
    const b = await open("forgotten");
    expect(b.status, JSON.stringify(b.json)).toBe(200);
    expect(b.json.url).toBe(a.json.url);
    expect(keptPorts()).toEqual({ [key]: portOf(a) });
  });
  it("a refused pin with no safe state folder answers no-preview-place", async () => {
    await start({ stateDir: false });
    mkApp("nostatepin", 5251);
    const r = await open("nostatepin");
    expect(r.status).toBe(409);
    expect(r.json.error).toBe("no-preview-place");
  });
});
