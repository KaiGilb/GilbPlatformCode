// @vitest-environment node
// run_apple_app (0.5.12): the bridge builds a project's Apple app for the iOS Simulator and runs it, outside the sandbox, after the person's yes for the project.
//   MOCK - a fake `exec` stands in for xcodebuild and simctl: the locks, the grant, the argument list, the caps, the answer.
//   REAL - the pieces that need no Xcode run for real here (the process runner's timeout and output cap, the grant book on disk).
// The real Xcode run is in appleRun.real.test.mjs (it runs only on a Mac with Xcode, and only when AR1_REAL=1).
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as A from "./appleRun.ts";
import { createGrantBook, TOOL_GRANTS, validateRequest, applyGrants, mergeGrant } from "./settingGrants.ts";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "applerun-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const UDID = "11111111-2222-3333-4444-555555555555";
const DEVICES = JSON.stringify({ devices: {
  "com.apple.CoreSimulator.SimRuntime.iOS-18-2": [{ udid: "AAAAAAAA-2222-3333-4444-555555555555", name: "iPhone 16", state: "Shutdown", isAvailable: true }],
  "com.apple.CoreSimulator.SimRuntime.iOS-26-5": [{ udid: UDID, name: "iPhone 17", state: "Shutdown", isAvailable: true }, { udid: "BBBBBBBB-2222-3333-4444-555555555555", name: "iPad Pro", state: "Shutdown", isAvailable: true }],
  "com.apple.CoreSimulator.SimRuntime.watchOS-26-5": [{ udid: "CCCCCCCC-2222-3333-4444-555555555555", name: "Apple Watch", state: "Shutdown", isAvailable: true }],
} });

/** A project folder with an Xcode project in it. Returns { proj, own }. */
function makeProject(name = "proj") {
  const proj = path.join(root(), name);
  fs.mkdirSync(path.join(proj, "App.xcodeproj"), { recursive: true });
  fs.writeFileSync(path.join(proj, "App.xcodeproj", "project.pbxproj"), "// fake");
  const own = path.join(root(), "own");
  fs.mkdirSync(own, { recursive: true });
  return { proj: fs.realpathSync.native(proj), own };
}

/** A fake exec that records every call and answers like xcodebuild and simctl would. */
function fakeExec(over = {}) {
  const calls = [];
  const exec = async (cmd, args, o) => {
    calls.push({ cmd, args, o });
    const base = { code: 0, signal: null, timedOut: false, truncated: false, tail: "", out: "" };
    const key = `${path.basename(cmd)} ${args[0]}`;
    if (over[key]) { const r = await over[key](args, o); if (r) return { ...base, ...r }; }
    if (cmd.endsWith("xcodebuild") && args[0] === "-list") return { ...base, out: JSON.stringify({ project: { schemes: ["App"] } }) };
    if (cmd.endsWith("xcrun") && args[0] === "simctl" && args[1] === "list") return { ...base, out: DEVICES };
    if (cmd.endsWith("xcodebuild")) {
      const dd = args[args.indexOf("-derivedDataPath") + 1];
      const app = path.join(dd, "Build", "Products", "Debug-iphonesimulator", "App.app");
      fs.mkdirSync(app, { recursive: true });
      return { ...base, tail: "** BUILD SUCCEEDED **" };
    }
    if (cmd.endsWith("plutil")) return { ...base, out: "com.test.app\n" };
    if (args[1] === "io") { fs.writeFileSync(args[args.length - 1], PNG); return base; }
    return base;
  };
  return { exec, calls };
}
const xcodebuildBuild = (calls) => calls.find((c) => c.cmd.endsWith("xcodebuild") && c.args.includes("build"));
const noHit = () => null;
const noBlock = () => null;
function deps(p, over = {}) {
  const f = over.fake ?? fakeExec();
  return { project: p.proj, projectName: "proj", ownRoot: p.own, protectedHit: noHit, writeBlock: noBlock, hasGrant: () => true, requestGrant: () => {}, busy: new Set(), platform: "darwin", env: { HOME: "/h", PATH: "/x", ANTHROPIC_API_KEY: "secret", GITHUB_TOKEN: "t" }, exec: f.exec, sleep: async () => {}, ...over, _f: f };
}
const run = (p, input, over) => { const d = deps(p, over); return A.runAppleApp(input, d).then((r) => ({ r, d })); };
const ranNothing = (d) => expect(d._f.calls.length).toBe(0);

describe("the locks: the project path", () => {
  it("refuses a path outside the project folder", async () => {
    const p = makeProject();
    const out = path.join(root(), "outside", "X.xcodeproj");
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "project.pbxproj"), "x");
    for (const bad of [out, "../outside/X.xcodeproj"]) {
      const { r, d } = await run(p, { path: bad });
      expect(r.isError).toBe(true);
      expect(r.text).toMatch(/inside the project folder/);
      ranNothing(d);
    }
  });
  it("refuses a link that leaves the project (the file itself, a folder above it, and the pbxproj inside)", async () => {
    const p = makeProject();
    const outside = path.join(root(), "elsewhere");
    fs.mkdirSync(path.join(outside, "Out.xcodeproj"), { recursive: true });
    fs.writeFileSync(path.join(outside, "Out.xcodeproj", "project.pbxproj"), "x");
    fs.symlinkSync(path.join(outside, "Out.xcodeproj"), path.join(p.proj, "Link.xcodeproj"));
    fs.symlinkSync(outside, path.join(p.proj, "dir"));
    fs.mkdirSync(path.join(p.proj, "Pb.xcodeproj"));
    fs.symlinkSync(path.join(outside, "Out.xcodeproj", "project.pbxproj"), path.join(p.proj, "Pb.xcodeproj", "project.pbxproj"));
    for (const bad of ["Link.xcodeproj", "dir/Out.xcodeproj", "Pb.xcodeproj"]) {
      const { r, d } = await run(p, { path: bad });
      expect(r.isError, bad).toBe(true);
      expect(r.text, bad).toMatch(/link|inside the project folder/);
      ranNothing(d);
    }
  });
  it("refuses a protected place", async () => {
    const p = makeProject();
    const { r, d } = await run(p, { path: "App.xcodeproj" }, { protectedHit: (x) => (x.includes("App.xcodeproj") ? "the Xcode cache" : null) });
    expect(r.isError).toBe(true);
    expect(r.text).toBe("This place is protected: the Xcode cache.");
    ranNothing(d);
  });
  it("refuses a file that is not an Xcode project", async () => {
    const p = makeProject();
    fs.writeFileSync(path.join(p.proj, "x.txt"), "x");
    fs.mkdirSync(path.join(p.proj, "folder"));
    for (const bad of ["x.txt", "folder", "missing.xcodeproj"]) expect((await run(p, { path: bad })).r.isError).toBe(true);
  });
});

describe("the locks: no archive, device or signing, and no agent text as an argument", () => {
  it("refuses every field but path, scheme and device", async () => {
    const p = makeProject();
    for (const extra of [{ args: ["-exportArchive"] }, { destination: "generic/platform=iOS" }, { archive: true }, { configuration: "Release" }, { allowProvisioningUpdates: true }, { codeSign: "yes" }, { CODE_SIGNING_ALLOWED: "YES" }, { team: "ABCDE12345" }]) {
      const { r, d } = await run(p, { path: "App.xcodeproj", ...extra });
      expect(r.isError, JSON.stringify(extra)).toBe(true);
      expect(r.text).toMatch(/takes only path, scheme and device/);
      ranNothing(d);
    }
  });
  it("refuses a scheme or a device that is not a plain name or not one the tools list, and never passes it on", async () => {
    const p = makeProject();
    for (const scheme of ["-exportArchive", "-allowProvisioningUpdates", "App; rm -rf ~", "Other"]) {
      const { r, d } = await run(p, { path: "App.xcodeproj", scheme });
      expect(r.isError, scheme).toBe(true);
      expect(xcodebuildBuild(d._f.calls), scheme).toBeUndefined();
      for (const c of d._f.calls) expect(c.args.join(" ")).not.toContain(scheme.slice(0, 8) === "App; rm " ? "rm -rf" : "-exportArchive");
    }
    const { r, d } = await run(p, { path: "App.xcodeproj", device: "--udid=../../x" });
    expect(r.isError).toBe(true);
    expect(xcodebuildBuild(d._f.calls)).toBeUndefined();
  });
  it("the build arguments are the fixed ones: Simulator only, signing off, derived data in the bridge's folder", async () => {
    const p = makeProject();
    const { r, d } = await run(p, { path: "App.xcodeproj" });
    expect(r.isError).toBe(false);
    const b = xcodebuildBuild(d._f.calls);
    const a = b.args;
    expect(a).toEqual(["-project", path.join(p.proj, "App.xcodeproj"), "-scheme", "App", "-configuration", "Debug", "-destination", `platform=iOS Simulator,id=${UDID}`, "-derivedDataPath", path.join(p.own, "proj", "derived"), "CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO", "CODE_SIGN_IDENTITY=", "build"]);
    const all = d._f.calls.map((c) => c.args.join(" ")).join("\n");
    for (const banned of ["archive", "-exportArchive", "-allowProvisioningUpdates", "generic/platform=iOS ", "platform=iOS,", "CODE_SIGNING_ALLOWED=YES", "DEVELOPMENT_TEAM"]) expect(all).not.toContain(banned);
    expect(a.join(" ")).not.toMatch(/\barchive\b/);
    // no command but the four developer tools, each by absolute path
    expect([...new Set(d._f.calls.map((c) => c.cmd))].sort()).toEqual(["/usr/bin/plutil", "/usr/bin/xcodebuild", "/usr/bin/xcrun"]);
  });
  it("the build gets a short environment: no token, no API key", async () => {
    const p = makeProject();
    const { d } = await run(p, { path: "App.xcodeproj" });
    for (const c of d._f.calls) { expect(c.o.env.ANTHROPIC_API_KEY).toBeUndefined(); expect(c.o.env.GITHUB_TOKEN).toBeUndefined(); expect(c.o.env.HOME).toBe("/h"); }
  });
  it("is Mac only: on any other system it refuses with one plain sentence and starts nothing (not even a grant request)", async () => {
    const p = makeProject();
    for (const platform of ["linux", "win32", "freebsd"]) {
      let asked = 0;
      const { r, d } = await run(p, { path: "App.xcodeproj" }, { platform, hasGrant: () => true, requestGrant: () => { asked += 1; } });
      expect(r.isError, platform).toBe(true);
      expect(r.text, platform).toBe("Apple apps can be built only on a Mac with Xcode.");
      expect(asked).toBe(0);
      ranNothing(d);
    }
  });
});

describe("the grant: nothing runs before the person's yes", () => {
  it("without a grant: waiting for the person, one request made, and NO process started", async () => {
    const p = makeProject();
    let asked = 0;
    const { r, d } = await run(p, { path: "App.xcodeproj" }, { hasGrant: () => false, requestGrant: () => { asked += 1; } });
    expect(r.isError).toBe(false);
    expect(r.text).toBe(A.WAITING_TEXT);
    expect(asked).toBe(1);
    ranNothing(d);
  });
  it("a bad path is refused even without a grant (and asks for nothing)", async () => {
    const p = makeProject();
    let asked = 0;
    const { r } = await run(p, { path: "nope.xcodeproj" }, { hasGrant: () => false, requestGrant: () => { asked += 1; } });
    expect(r.isError).toBe(true);
    expect(asked).toBe(0);
  });
});

describe("the grant book: once per project, checked again every call", () => {
  const refOf = (id, dir) => ({ id, folderId: `1:${id.length}`, root: dir });
  function book(stateDir) { const b = createGrantBook({ stateDir, bridgeVersion: "t" }); b.load(); return b; }
  function approve(b, ref) {
    expect(b.requestTool(ref, "tool.apple-run", TOOL_GRANTS["tool.apple-run"], "turn1")).toBe("pending");
    const [q] = b.listRequests(ref.id);
    expect(q.normalized).toEqual({ setting: "tool.apple-run", value: true });
    const g = b.grant(q.requestId, q.nonce, q.hash, "k");
    expect(g.ok).toBe(true);
    return g.grant;
  }
  it("the agent cannot ask for it through request_setting, and it widens no sandbox setting", () => {
    const ref = refOf("projA", root());
    expect(validateRequest({ setting: "tool.apple-run", value: true, reason: "x" }, ref).ok).toBe(false);
    const base = { sandbox: { network: {} } };
    mergeGrant(base, { setting: "tool.apple-run", value: true }, "folder");
    expect(base).toEqual({ sandbox: { network: {} } });
    expect(A.APPLE_RUN_GRANT).toBe("tool.apple-run");
    expect(A.APPLE_RUN_CARD).toBe(TOOL_GRANTS["tool.apple-run"]);
  });
  it("a card is needed: no grant until the app's approval (nonce and hash) is given", () => {
    const sd = path.join(root(), "state"); fs.mkdirSync(sd);
    const b = book(sd); const ref = refOf("projA", root());
    expect(b.hasToolGrant(ref, "tool.apple-run")).toBe(false);
    expect(b.requestTool(ref, "tool.apple-run", "r", "t")).toBe("pending");
    const [q] = b.listRequests(ref.id);
    expect(b.grant(q.requestId, "wrong", q.hash, "k").ok).toBe(false);
    expect(b.grant(q.requestId, q.nonce, "0".repeat(64), "k").ok).toBe(false);
    expect(b.hasToolGrant(ref, "tool.apple-run")).toBe(false);
    expect(b.grant(q.requestId, q.nonce, q.hash, "k").ok).toBe(true);
    expect(b.hasToolGrant(ref, "tool.apple-run")).toBe(true);
    expect(b.requestTool(ref, "tool.apple-run", "r", "t2")).toBe("granted");
  });
  it("a grant in project A does not cover project B", () => {
    const sd = path.join(root(), "state"); fs.mkdirSync(sd);
    const b = book(sd); const a = refOf("projA", root()); const bb = refOf("projB", root());
    approve(b, a);
    expect(b.hasToolGrant(a, "tool.apple-run")).toBe(true);
    expect(b.hasToolGrant(bb, "tool.apple-run")).toBe(false);
    // the same project name on a different folder (recreated) is not covered either
    expect(b.hasToolGrant({ ...a, folderId: "9:9" }, "tool.apple-run")).toBe(false);
  });
  it("a grant file planted or edited by hand grants nothing; a copy of A's entry under B grants nothing", () => {
    const sd = path.join(root(), "state"); fs.mkdirSync(sd);
    const b = book(sd); const a = refOf("projA", root()); const bb = refOf("projB", root());
    const g = approve(b, a);
    const file = (id) => path.join(sd, "projects", id, "granted-settings.json");
    // hand-made entry, no valid seal
    fs.mkdirSync(path.dirname(file("projB")), { recursive: true });
    fs.writeFileSync(file("projB"), JSON.stringify({ version: 1, grants: [{ ...g, projectId: "projB", folderId: bb.folderId }] }));
    // A's file with the setting changed to a lookalike and with a forged seal
    const text = fs.readFileSync(file("projA"), "utf8").replace('"mac": "', '"mac": "00');
    fs.writeFileSync(file("projA"), text);
    const b2 = book(sd);
    expect(b2.hasToolGrant(bb, "tool.apple-run")).toBe(false);
    expect(b2.hasToolGrant(a, "tool.apple-run")).toBe(false);
  });
  it("removing the grant stops the next call, and a restart keeps it removed", () => {
    const sd = path.join(root(), "state"); fs.mkdirSync(sd);
    const b = book(sd); const a = refOf("projA", root());
    const g = approve(b, a);
    expect(b.listGrants(a).map((x) => x.id)).toEqual([g.id]);
    expect(b.revoke(g.id).ok).toBe(true);
    expect(b.hasToolGrant(a, "tool.apple-run")).toBe(false);
    expect(book(sd).hasToolGrant(a, "tool.apple-run")).toBe(false);
  });
  it("end to end: the tool waits, the person approves, the tool runs, the grant is removed, the tool waits again", async () => {
    const sd = path.join(root(), "state"); fs.mkdirSync(sd);
    const b = book(sd); const p = makeProject(); const ref = refOf("proj", p.proj);
    const over = { hasGrant: () => b.hasToolGrant(ref, "tool.apple-run"), requestGrant: () => { b.requestTool(ref, "tool.apple-run", "x", "t"); } };
    let { r, d } = await run(p, { path: "App.xcodeproj" }, over);
    expect(r.text).toBe(A.WAITING_TEXT); ranNothing(d);
    const [q] = b.listRequests("proj");
    const g = b.grant(q.requestId, q.nonce, q.hash, "k");
    ({ r, d } = await run(p, { path: "App.xcodeproj" }, over));
    expect(JSON.parse(r.text).status).toBe("ok");
    b.revoke(g.grant.id);
    ({ r, d } = await run(p, { path: "App.xcodeproj" }, over));
    expect(r.text).toBe(A.WAITING_TEXT); ranNothing(d);
  });
});

describe("what it returns", () => {
  it("the exit status, the log end, the bundle id, the launch and the screenshot (as an image and as a file in reports/)", async () => {
    const p = makeProject();
    const { r, d } = await run(p, { path: "App.xcodeproj" });
    expect(r.isError).toBe(false);
    const j = JSON.parse(r.text);
    expect(j).toMatchObject({ status: "ok", exit: 0, scheme: "App", device: "iPhone 17", bundleId: "com.test.app", launched: true, screenshotShown: true });
    expect(String(j.screenshot).replace(/\\/g, "/")).toBe("reports/apple-run.png"); // compared the same on every system
    expect(j.buildLogEnd).toContain("BUILD SUCCEEDED");
    expect(r.image).toEqual({ data: PNG.toString("base64"), mimeType: "image/png" });
    expect(fs.readFileSync(path.join(p.proj, "reports", "apple-run.png")).equals(PNG)).toBe(true);
    // a second run never overwrites the first
    const again = await run(p, { path: "App.xcodeproj" });
    expect(String(JSON.parse(again.r.text).screenshot).replace(/\\/g, "/")).toBe("reports/apple-run-2.png");
    // the device the run started is shut down again
    expect(d._f.calls.some((c) => c.args[1] === "shutdown" && c.args[2] === UDID)).toBe(true);
    // the newest iPhone is the default, not the iPad and not the older runtime
    expect(d._f.calls.find((c) => c.args[1] === "boot").args[2]).toBe(UDID);
  });
  it("a device that was already running is left running", async () => {
    const p = makeProject();
    const booted = DEVICES.replace('"state":"Shutdown","isAvailable":true},{"udid":"BBBB', '"state":"Booted","isAvailable":true},{"udid":"BBBB');
    const fake = fakeExec({ "xcrun simctl": (args) => (args[1] === "list" ? { out: booted } : null) });
    const { d } = await run(p, { path: "App.xcodeproj" }, { fake });
    expect(d._f.calls.some((c) => c.args[1] === "boot")).toBe(false);
    expect(d._f.calls.some((c) => c.args[1] === "shutdown")).toBe(false);
  });
  it("a failed build returns the exit status and the end of the log, as an error", async () => {
    const p = makeProject();
    const fake = fakeExec({ "xcodebuild -project": (args) => (args.includes("build") ? { code: 65, tail: "error: Cannot find 'Foo' in scope\n** BUILD FAILED **" } : null) });
    const { r } = await run(p, { path: "App.xcodeproj" }, { fake });
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.text)).toMatchObject({ status: "build-failed", exit: 65 });
    expect(r.text).toContain("BUILD FAILED");
  });
  it("one run at a time per project", async () => {
    const p = makeProject();
    let release;
    const gate = new Promise((x) => { release = x; });
    const fake = fakeExec({ "xcodebuild -list": async () => { await gate; return null; } });
    const busy = new Set();
    const first = A.runAppleApp({ path: "App.xcodeproj" }, deps(p, { fake, busy }));
    await new Promise((x) => setTimeout(x, 20));
    const second = await A.runAppleApp({ path: "App.xcodeproj" }, deps(p, { busy }));
    expect(second.isError).toBe(true);
    expect(second.text).toMatch(/already running/);
    release();
    expect(JSON.parse((await first).text).status).toBe("ok");
    expect(busy.size).toBe(0);
  });
});

describe("the caps", () => {
  it("the log returned is at most 60 lines and 8 KB, with control characters and the bridge's folder removed", () => {
    const many = Array.from({ length: 500 }, (_, i) => `line ${i}`).join("\n");
    const t = A.trimLog(many, []);
    expect(t.split("\n").length).toBe(60);
    expect(t.endsWith("line 499")).toBe(true);
    const wide = A.trimLog("x".repeat(100000), []);
    expect(wide.length).toBe(8192);
    expect(A.trimLog("a /own/derived b \u001b[31mred\u001b[0m \u0007", ["/own/derived"])).toBe("a <bridge-folder> b red ");
  });
  it("a build over its time cap is reported as a timeout", async () => {
    const p = makeProject();
    const fake = fakeExec({ "xcodebuild -project": (args) => (args.includes("build") ? { timedOut: true, code: null, signal: "SIGKILL", tail: "compiling..." } : null) });
    const { r, d } = await run(p, { path: "App.xcodeproj" }, { fake, limits: { buildMs: 1234 } });
    expect(r.isError).toBe(true);
    expect(JSON.parse(r.text).status).toBe("build-timeout");
    expect(xcodebuildBuild(d._f.calls).o.timeoutMs).toBe(1234);
  });
  it("the time caps are handed to every step: 10 min build, 10 min boot, 2 min for the others", async () => {
    const p = makeProject();
    const { d } = await run(p, { path: "App.xcodeproj" });
    const t = (f) => d._f.calls.find(f).o.timeoutMs;
    expect(t((c) => c.args.includes("build"))).toBe(600000);
    expect(t((c) => c.args[1] === "bootstatus")).toBe(600000);
    expect(t((c) => c.args[1] === "install")).toBe(120000);
    expect(t((c) => c.args[1] === "launch")).toBe(120000);
    expect(t((c) => c.args[1] === "io")).toBe(120000);
    for (const c of d._f.calls) expect(c.o.captureBytes).toBe(64 * 1024 * 1024);
  });
  // A process group is POSIX; on Windows the runner is not used (the tool refuses on any system but a Mac), so this runs on darwin and linux only.
  it.skipIf(process.platform === "win32")("REAL runner: a process over its time cap is killed with its whole group; one over its output cap is stopped", async () => {
    const t0 = Date.now();
    const slow = await A.spawnExec("/bin/sh", ["-c", "sleep 30 & sleep 30"], { cwd: root(), env: { PATH: "/bin:/usr/bin" }, timeoutMs: 300, captureBytes: 1 << 20 });
    expect(slow.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(8000);
    const loud = await A.spawnExec("/usr/bin/yes", ["spam"], { cwd: root(), env: { PATH: "/bin:/usr/bin" }, timeoutMs: 20000, captureBytes: 100000 });
    expect(loud.truncated).toBe(true);
    expect(loud.tail.length).toBeLessThanOrEqual(A.APPLE_LIMITS.logBytes * 2);
  });
});
