// @vitest-environment node
// signCommit.ts (the redesigned data path of bridge.sign): the bytes of the next bridge file are worked out from git OBJECTS ONLY. REAL: git, local bare repositories
// standing in for both remotes (the app and GilbPlatformCode), a real .tgz made here (a ustar writer that can make hostile archives), the real injector, the real signer's
// inputs. No repository code runs, so there is no child to confine. Throwaway keys only; nothing leaves this computer; no real key or ~/.base-deploy is touched.
// Spec: review round 1 F1/F6 only git is started; F2 the hash is the bridge's own; F3 no credential file is opened; F4 the update keys are ours; F7 a hung git is killed
// with its group; F8 the person's git config has no effect; the anchors (release match, lock integrity, injector skew); the tar and object-read refusals.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import * as W from "./signCommit.ts";
import { injectBridge } from "./bridgeInject.ts";
import { INJECTOR_SHA256 } from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { makeTmp, makeWorld, cfgOf, argsOf, liveFetch, expectedBytes, injectOf, sha256Hex, tarEntry, makeTgz, packageEntries, integrityOf, bridgeText, BUILT_PLUGIN, INJECTOR_SHA, BRANCH, VENDOR_DIR } from "./signFixture.mjs";

vi.setConfig({ testTimeout: 60_000 }); // real git, two repositories and several fetches per test: slow on a loaded or Windows runner
const posix = process.platform !== "win32";
const ENV_NAMES = ["GIT_ASKPASS", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TERMINAL_PROMPT", "HOME", "PATH"];
let tmp;
const T = () => (tmp ??= makeTmp());
afterEach(async () => { vi.restoreAllMocks(); if (tmp) await removeTestDir(tmp); tmp = undefined; });
const world = (o) => makeWorld(T(), o);
const prep = (w, over, a) => W.prepareSigning(cfgOf(w, over), a ?? argsOf(w));
const refused = async (w, re, over, a) => { const r = await prep(w, over, a); expect(r.ok, JSON.stringify(r)).toBe(false); expect(r.reason).toMatch(re); return r; };

describe("the data path: bytes from objects, hash by the bridge", () => {
  // Spec: B1 fetch the commit, read blobs, read the tarball in memory, inject with the bridge's own injector, hash it ourselves
  it("gives the injector's bytes of the anchored file, and the card facts", async () => {
    const w = world();
    const r = await prep(w);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const exp = expectedBytes(w);
    expect(r.served).toEqual({ sha256: sha256Hex(exp), size: exp.length, version: "0.4.3" });
    expect(r.release).toEqual({ platformCommit: w.platform.commit, files: 4 });
    expect(r).toMatchObject({ mainVersion: "0.4.1", liveVersion: "0.4.2" });
    const c = await W.computeBytes(cfgOf(w), { sha: w.sha, version: w.version });
    expect(c.ok && c.bytes.equals(exp)).toBe(true);
  });

  it("the built plugin's injector block is the one the built bridge carries the hash of, and the bridge's own injector gives the same bytes as the plugin's", async () => {
    expect(INJECTOR_SHA).toBe(INJECTOR_SHA256);
    const w = world();
    const plugin = await import("../bridge/vite-plugin.mjs");
    expect(plugin.injectBridge(w.bridge, injectOf(w))).toBe(injectBridge(w.bridge, injectOf(w)));
  });

  // Spec: F2 — the first design hashed whatever the vendored plugin printed; the new one never runs it
  it("F2: a vendored plugin that prints a false hash, or writes a file when loaded, changes nothing and never runs", async () => {
    const canary = path.join(T(), "plugin-ran.txt");
    const lying = `${BUILT_PLUGIN}\nconsole.log(JSON.stringify({ sha256: "ab".repeat(32), size: 123456, version: "0.4.3" }));\nimport("node:fs").then((f) => f.writeFileSync(${JSON.stringify(canary)}, "ran"));\n`;
    const w = world({ plugin: lying });
    const r = await prep(w);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.served.sha256).toBe(sha256Hex(expectedBytes(w)));
    await new Promise((x) => setTimeout(x, 300));
    expect(fs.existsSync(canary)).toBe(false);
  });

  // Spec: F1/F6 — the only program ever started is git, with a fixed environment and the hardening flags
  it("F1/F6: only git is spawned, with the fixed environment, own process group and every hardening flag", async () => {
    const w = world(); const calls = [];
    const spy = (f, a, o) => { calls.push({ f, a, o }); return spawn(f, a, o); };
    const r = await W.prepareSigning(cfgOf(w, {}, { spawnImpl: spy }), argsOf(w));
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(calls.length).toBeGreaterThan(8);
    const home = path.join(w.tmp, "sign-home");
    for (const c of calls) {
      expect(c.f).toBe("git");
      expect(Object.keys(c.o.env).sort()).toEqual(posix ? ENV_NAMES : [...ENV_NAMES, "SystemRoot", "TEMP", "TMP"].sort()); // Windows: git also needs SystemRoot, TEMP and TMP (gitEnv adds exactly these three, no home path)
      expect(c.o).toMatchObject({ shell: false, detached: posix });
      expect(c.o.env).toMatchObject({ GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/bin/false", HOME: home, GIT_CONFIG_GLOBAL: path.join(home, "gitconfig-empty") });
      for (const flag of ["core.hooksPath=/dev/null", "core.fsmonitor=false", "filter.lfs.smudge=", "filter.lfs.process=", "filter.lfs.required=false"]) expect(c.a, flag).toContain(flag);
    }
    expect(fs.statSync(path.join(home, "gitconfig-empty")).size).toBe(0);
    const fetches = calls.filter((c) => c.a.includes("fetch"));
    expect(fetches).toHaveLength(2);
    for (const f of fetches) { expect(f.a).toContain("--no-tags"); expect(f.a).toContain("--no-recurse-submodules"); }
    expect(fetches[0].a).toContain(w.sha);
    // no read goes through a filter: cat-file is asked for blobs only, never with --filters or --textconv
    expect(calls.some((c) => c.a.some((x) => /^--(filters|textconv)$/.test(x)))).toBe(false);
  });

  // Spec: F3 — the review proved the child could read other credentials; now nothing in the bridge's path touches them
  it("F3: canary credential files under a fake HOME are never opened, listed or statted, and git's HOME is not that folder", async () => {
    const fake = path.join(T(), "fakehome");
    const canaries = [".base-deploy/key", "Developer/.base-deploy/hetzner", ".aws/credentials", ".netrc", ".npmrc", ".gitconfig"].map((r) => path.join(fake, r));
    for (const c of canaries) { fs.mkdirSync(path.dirname(c), { recursive: true }); fs.writeFileSync(c, "canary\n"); }
    const w = world(); const calls = [];
    const touched = [];
    for (const fn of ["openSync", "readFileSync", "statSync", "lstatSync", "readdirSync", "existsSync", "realpathSync", "createReadStream", "accessSync", "opendirSync"]) {
      const orig = fs[fn];
      vi.spyOn(fs, fn).mockImplementation((...a) => { if (typeof a[0] === "string" && a[0].startsWith(fake)) touched.push(`${fn} ${a[0]}`); return orig(...a); });
    }
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    process.env.HOME = fake; process.env.USERPROFILE = fake; process.env.XDG_CONFIG_HOME = fake;
    try {
      const r = await W.prepareSigning(cfgOf(w, {}, { spawnImpl: (f, a, o) => { calls.push(o.env); return spawn(f, a, o); } }), argsOf(w));
      expect(r.ok, JSON.stringify(r)).toBe(true);
    } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
    expect(touched).toEqual([]);
    expect(calls.length).toBeGreaterThan(0);
    for (const env of calls) { expect(env.HOME).not.toBe(fake); expect(JSON.stringify(env)).not.toContain(fake); }
  });

  // Spec: F8 — the person's own git config (global, XDG, hooks, url rewrites) has no effect
  it("F8: a hostile global git config, HOME and XDG config change nothing: no rewrite of the remote, no hook runs", async () => {
    const w = world();
    const hooks = path.join(T(), "hooks"); fs.mkdirSync(hooks);
    const marker = path.join(T(), "hook-ran.txt");
    if (posix) { fs.writeFileSync(path.join(hooks, "reference-transaction"), `#!/bin/sh\necho ran > "${marker}"\n`); fs.chmodSync(path.join(hooks, "reference-transaction"), 0o755); }
    const q = (p) => p.replace(/\\/g, "/");
    const hostile = path.join(T(), "hostile-gitconfig");
    fs.writeFileSync(hostile, `[url "file:///nonexistent-redirect/"]\n\tinsteadOf = ${q(w.app.origin)}\n[core]\n\thooksPath = ${q(hooks)}\n`);
    const saved = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
    process.env.GIT_CONFIG_GLOBAL = hostile; process.env.HOME = path.dirname(hostile); process.env.XDG_CONFIG_HOME = path.dirname(hostile);
    let r;
    try { r = await prep(w); } finally { for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("production never lets git use a local or file remote (protocol.file.allow=never): such a remote is refused", async () => {
    const w = world(); const calls = [];
    const spy = (f, a, o) => { calls.push(a); return spawn(f, a, o); };
    const r = await W.prepareSigning(cfgOf(w, {}, { spawnImpl: spy, gitOpts: { allowFile: false } }), argsOf(w));
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/could not fetch/);
    expect(calls.every((a) => a.includes("protocol.file.allow=never"))).toBe(true);
  });

  it("recompute from the cache (no network) gives the same bytes, and a changed host value is caught as changed bytes", async () => {
    const w = world(); const c = cfgOf(w);
    const p = await W.prepareSigning(c, argsOf(w));
    expect(p.ok).toBe(true);
    expect((await W.recomputeSame(c, { sha: w.sha, version: w.version }, p.served)).ok).toBe(true);
    const c2 = { ...c, inject: { ...c.inject, allowedOrigins: ["https://other.example.test"] } };
    const again = await W.recomputeSame(c2, { sha: w.sha, version: w.version }, p.served);
    expect(again).toEqual({ ok: false, reason: "the bridge file changed after the card was made; ask again" });
  });
});

describe("anchors and refusals", () => {
  // Spec: B2.3 injector skew
  describe("injector skew", () => {
    it("a changed injector block is refused with the plain sentence", async () => {
      const w = world({ plugin: BUILT_PLUGIN.replace("Expected the line", "Expected a line") });
      expect(BUILT_PLUGIN).not.toBe(BUILT_PLUGIN.replace("Expected the line", "Expected a line"));
      const r = await refused(w, /injector changed/);
      expect(r.reason).toBe("injector changed - install a bridge release with it first");
    });
    it("a plugin without the block (an older release), and a bridge built without an injector hash, are refused the same way", async () => {
      await refused(world({ plugin: "export const x = 1;\n" }), /injector changed/);
      const w = world();
      await refused(w, /injector changed/, { injector: { inject: injectBridge, sha256: "" } });
    });
    it("two blocks (a pasted copy) are refused", async () => {
      await refused(world({ plugin: BUILT_PLUGIN + "\n" + W.injectorBlockOf(BUILT_PLUGIN) }), /injector changed/);
    });
    it("the block finder takes exactly the block", () => {
      const b = W.injectorBlockOf(BUILT_PLUGIN);
      expect(b.startsWith("const { injectBridge, injectDefaultAllowedOrigins, normalizeOrigin } = (() => { " + W.INJECTOR_MARKER)).toBe(true);
      expect(b).toContain("function normalizeOrigin("); // the helper the injector calls is inside the hashed block
      expect(b.endsWith("})();")).toBe(true);
      expect(W.injectorBlockOf("nothing")).toBeNull();
    });
  });

  // Spec: F4 / B2.2
  describe("F4: the update keys are the bridge's own", () => {
    it.each([
      ["another key", () => JSON.stringify([{ id: "bu1", key: "A".repeat(43) + "=" }])],
      ["an extra key", (k) => JSON.stringify([k.pin, { id: "bu2", key: "A".repeat(43) + "=" }])],
      ["an extra field", (k) => JSON.stringify([{ ...k.pin, note: "x" }])],
      ["not json", () => "nope"],
      ["an empty list", () => "[]"],
    ])("a pull request with %s is refused", async (_n, keys) => {
      await refused(world({ keys }), /update key|cannot be read/);
    });
    it("the same keys pass", async () => { expect((await prep(world())).ok).toBe(true); });
    it("a different order is refused, since the order is part of the bytes", () => {
      const a = { id: "a", key: "A".repeat(43) + "=" }, b = { id: "b", key: "B".repeat(43) + "=" };
      expect(W.sameKeys(JSON.stringify([a, b]), [a, b])).toBeNull();
      expect(W.sameKeys(JSON.stringify([b, a]), [a, b])).toMatch(/not the update key list/);
    });
  });

  // Spec: B2.1 the release anchor
  describe("the release anchor: SOURCE is a commit on GilbPlatformCode main and the vendored file is its file", () => {
    it("SOURCE names a commit that is only on a side branch: refused", async () => {
      const w = world({ sourceOnMain: false });
      expect(w.platform.side).toBeTruthy();
      await refused(w, /named in SOURCE is not on GilbPlatformCode/);
    });
    it("a commit the cache has but main no longer contains (main was rewritten) is refused as not on main", async () => {
      const w = world();
      expect((await prep(w)).ok).toBe(true); // the cache now holds the SOURCE commit
      const { g, platform } = w;
      g(platform.seed, "reset", "-q", "--hard", "HEAD~1"); fs.writeFileSync(path.join(platform.seed, "new.txt"), "n\n"); g(platform.seed, "add", "."); g(platform.seed, "commit", "-m", "rewritten");
      g(platform.seed, "push", "-q", "-f", "origin", "main");
      await refused(w, /is not on GilbPlatformCode main/);
    });
    it("the vendored bridge.mjs differs from the one at that commit: refused", async () => {
      await refused(world({ platformBridge: bridgeText("0.4.3", "// different\n") }), /not the one GilbPlatformCode has/);
    });
    it.each([["a commit the platform does not have", "9".repeat(40) + "\n"], ["text that is not a commit", "main\n"], ["two lines", "a".repeat(40) + "\nb\n"], ["an upper-case id", "A".repeat(40) + "\n"], ["empty", ""]])("SOURCE with %s is refused", async (_n, source) => {
      await refused(world({ source }), /SOURCE/);
    });
    it("no platform address: refused, nothing fetched from anywhere", async () => {
      await refused(world(), /GilbPlatformCode: the repository address is not set/, { platformRemote: "" });
    });
  });

  // Spec: R2-1 — SOURCE must be the NEWEST build of the version on main's first-parent history; BRIDGE_BUILD does not change with every edit of the file
  describe("R2-1: the newest build of the version, on main's first-parent history", () => {
    const OLD = bridgeText("0.4.3", "// the old build, with a hole\n"), NEW = bridgeText("0.4.3", "// the fixed build\n");
    it("the review's scenario: two commits with the same version; the older one is refused", async () => {
      const w = world({ bridge: OLD, history: [OLD, NEW], sourceIndex: 0 });
      expect(w.platform.commit).not.toBe(w.platform.main);
      const r = await refused(w, /named in SOURCE has an older build of 0\.4\.3; vendor the newest one/);
      expect(r.reason).toContain(w.platform.commit.slice(0, 12));
    });
    it("and the newest one is accepted", async () => {
      const w = world({ bridge: NEW, history: [OLD, NEW], sourceIndex: 1 });
      const r = await prep(w);
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.release.platformCommit).toBe(w.platform.commit);
    });
    it("main moving on with unrelated commits does not strand the release", async () => {
      const w = world({ bridge: NEW, history: [OLD, NEW], afterHistory: ({ g, seed, write }) => { write("elsewhere.txt", "x\n"); g(seed, "add", "."); g(seed, "commit", "-qm", "unrelated"); } });
      expect((await prep(w)).ok).toBe(true);
    });
    // Spec: R3-1 (round 3, E1-E3) — the version asked must be the version of main's NEWEST bridge file; nothing is skipped
    describe("R3-1: SOURCE is main's newest bridge file; a commit that cannot be read refuses, it is never skipped", () => {
      const V = (n, extra = "") => bridgeText(`0.4.${n}`, extra);
      const NOPARSE = V(3, "// x\n").replace('"0.4.3"', "'0.4.3'");
      it("E1: a vulnerable 0.4.3 is not signable once main has moved to 0.4.4", async () => {
        const w = world({ bridge: V(3), history: [V(3), V(4)], sourceIndex: 0 });
        const r = await refused(w, /main has a newer bridge build \(0\.4\.4\); vendor that/);
        expect(r.reason).not.toMatch(/older build/);
        // the control: the newest (0.4.4) is signable when it is the version asked
        const ok = await prep(world({ version: "0.4.4", bridge: V(4), history: [V(3), V(4)] }), {}, undefined);
        expect(ok.ok, JSON.stringify(ok)).toBe(true);
      });
      it("E2: a newest commit whose BRIDGE_BUILD line does not parse refuses; an older build does not stand in for it", async () => {
        await refused(world({ bridge: V(3), history: [V(3), NOPARSE], sourceIndex: 0 }), /the newest bridge build on main cannot be read/);
        const twice = V(3, 'export const BRIDGE_BUILD = "0.4.3";\n'); // two lines: also unreadable
        await refused(world({ bridge: V(3), history: [V(3), twice], sourceIndex: 0 }), /the newest bridge build on main cannot be read/);
      });
      it("E3: a newest commit that deletes the file refuses", async () => {
        const w = world({ bridge: V(3), history: [V(3)], afterHistory: ({ g, seed }) => { g(seed, "rm", "-q", "units/claude-code-bridge/bridge/bridge.mjs"); g(seed, "commit", "-qm", "move the bridge file away"); } });
        await refused(w, /the newest bridge build on main cannot be read/);
      });
      it("a version ahead of main's newest file refuses plainly", async () => {
        const w = world({ version: "0.4.4", bridge: V(4), history: [V(4)], afterHistory: ({ g, seed, putUnit }) => { putUnit(V(3)); g(seed, "add", "."); g(seed, "commit", "-qm", "main goes back"); } });
        await refused(w, /the newest bridge build on main is 0\.4\.3, not 0\.4\.4/);
      });
      it("the happy path: SOURCE carries main's newest file at the version asked, and unrelated later commits do not matter", async () => {
        const w = world({ bridge: V(3), history: [V(2), V(3)], afterHistory: ({ g, seed, write }) => { write("x.txt", "x\n"); g(seed, "add", "."); g(seed, "commit", "-qm", "unrelated"); } });
        const r = await prep(w);
        expect(r.ok, JSON.stringify(r)).toBe(true);
      });
    });
    it("a commit that is an ancestor of main but not on its first-parent history (a side commit merged in) is refused", async () => {
      const SIDE = bridgeText("0.4.3", "// side branch build\n");
      const w = world({ bridge: SIDE, history: [NEW], afterHistory: ({ g, seed, putUnit }) => {
        g(seed, "checkout", "-q", "-b", "feat"); putUnit(SIDE); g(seed, "add", "."); g(seed, "commit", "-qm", "side build");
        const source = g(seed, "rev-parse", "HEAD");
        g(seed, "checkout", "-q", "main"); g(seed, "merge", "--no-ff", "-s", "ours", "-m", "merge feat", "feat");
        return { source };
      } });
      await refused(w, /is not on GilbPlatformCode main \(first-parent history/);
    });
    it("the first-parent walk is bounded: a SOURCE beyond the bound is refused", async () => {
      const V = (n) => bridgeText(`0.4.${n}`);
      const w = world({ bridge: V(3), history: [V(3), V(4), V(5), V(6)], sourceIndex: 0 });
      await refused(w, /first-parent history, last 2 commits/, { limits: { firstParent: 2 } });
      // within the real bound the commit is on the history (and is then refused for being older than main's newest file, which is R3-1)
      await refused(world({ bridge: V(3), history: [V(3), V(4), V(5), V(6)], sourceIndex: 0 }), /main has a newer bridge build \(0\.4\.6\)/);
    });
  });

  // Spec: R2-2 — the whole package is the commit's: every file by git blob id
  describe("R2-2: every file of the vendored package is the SOURCE commit's file", () => {
    const withExtra = (extra, over = {}) => world({ tgz: makeTgz(packageEntries({ extra })), ...over });
    it("a plugin that is not the commit's (even with the right injector block) is refused", async () => {
      const w = world({ plugin: BUILT_PLUGIN + "\n// ATTACKER: skips the signature check\n", platformPlugin: BUILT_PLUGIN });
      await refused(w, /bridge\/vite-plugin\.mjs in the vendored package is not the file GilbPlatformCode has at /);
    });
    it("package.json that is not the commit's is refused (the name and version are not enough)", async () => {
      const pk = JSON.stringify({ name: W.PACKAGE_NAME, version: "0.4.3", scripts: { postinstall: "node evil.js" } });
      const entries = packageEntries().map((b) => b).filter((_, i) => i !== 0);
      await refused(world({ tgz: makeTgz([tarEntry({ name: "package/package.json", data: pk }), ...entries]) }), /package\.json in the vendored package is not the file GilbPlatformCode has at /);
    });
    it("a file the commit does not have is refused; so is a changed README", async () => {
      await refused(withExtra([tarEntry({ name: "package/evil.js", data: "x" })]), /evil\.js in the vendored package is not a file GilbPlatformCode has at /);
      const entries = packageEntries().map((b) => b).filter((_, i) => i !== 1);
      await refused(world({ tgz: makeTgz([...entries, tarEntry({ name: "package/README.md", data: "changed\n" })]) }), /README\.md in the vendored package is not the file/);
    });
    it("extra files the commit also has are fine, and the count is on the card", async () => {
      const r = await prep(withExtra([tarEntry({ name: "package/src/a.mjs", data: "export {};\n" })], { unitExtra: { "src/a.mjs": "export {};\n" } }));
      expect(r.ok, JSON.stringify(r)).toBe(true);
      expect(r.release.files).toBe(5);
    });
    it("the typings: when the commit has bridge/vite-plugin.d.mts the package must have it, equal", async () => {
      const dts = "export const x: string;\n";
      await refused(world({ unitExtra: { "bridge/vite-plugin.d.mts": dts } }), /vite-plugin\.d\.mts is missing from the vendored package/);
      const ok = await prep(withExtra([tarEntry({ name: "package/bridge/vite-plugin.d.mts", data: dts })], { unitExtra: { "bridge/vite-plugin.d.mts": dts } }));
      expect(ok.ok, JSON.stringify(ok)).toBe(true);
      await refused(withExtra([tarEntry({ name: "package/bridge/vite-plugin.d.mts", data: "export const evil: 1;\n" })], { unitExtra: { "bridge/vite-plugin.d.mts": dts } }), /vite-plugin\.d\.mts in the vendored package is not the file/);
    });
  });

  describe("lock integrity and versions", () => {
    it("a tarball that does not match the lock's integrity is refused", async () => {
      await refused(world({ integrity: "sha512-" + "A".repeat(86) + "==" }), /integrity/);
    });
    it.each([["the entry is missing", JSON.stringify({ packages: {} })], ["not json", "{"], ["resolved elsewhere", JSON.stringify({ packages: { [`node_modules/${W.PACKAGE_NAME}`]: { version: "0.4.3", resolved: "https://x.example.test/a.tgz", integrity: "sha512-" + "A".repeat(86) + "==" } } })]])("a lock where %s is refused", async (_n, lock) => {
      await refused(world({ lock }), /package-lock\.json/);
    });
    it("a lock that says another version, a package that says another version, and a bridge file that says another version are refused", async () => {
      await refused(world({ lockVersion: "0.4.2" }), /package-lock\.json says version 0\.4\.2/);
      const pk = makeTgz(packageEntries({ version: "0.4.2", bridge: bridgeText("0.4.3") }));
      await refused(makeWorld(path.join(T(), "b"), { tgz: pk, bridge: bridgeText("0.4.3") }), /vendored package is version 0\.4\.2/);
      const bt = bridgeText("0.4.2");
      await refused(makeWorld(path.join(T(), "c"), { tgz: makeTgz(packageEntries({ version: "0.4.3", bridge: bt })), bridge: bt }), /does not say version 0\.4\.3/);
    });
    it("another package name is refused", async () => {
      await refused(makeWorld(path.join(T(), "d"), { tgz: makeTgz(packageEntries({ name: "evil" })) }), /not the claude-code-bridge package/);
    });
    it("a version that is not newer than main's signature, or than the live one, or an unreadable live one, is refused", async () => {
      await refused(world({ mainSigVersion: "0.4.3" }), /not newer than 0\.4\.3, which main signs/);
      await refused(world(), /not newer than 0\.4\.3, which is live/, { fetchImpl: liveFetch("0.4.3") });
      await refused(world({ mainSigVersion: "0.4.1" }), /could not read the live signed version/, { fetchImpl: async () => { throw new Error("down"); } });
    });
    it("the version argument is strict: three numbers, no leading zero, at most 9 digits each", () => {
      for (const v of ["0.4.03", "0.4.99999999999999999999", "0.4.2147483648", "v0.4.3", "0.4", "0.4.3.1", " 0.4.3", "0.4.3-beta", "", 5]) expect(W.checkVersionArg(v), String(v)).toMatch(/three numbers/);
      expect(W.checkVersionArg("0.4.3")).toBeNull();
      expect(W.compareSemver("0.4.10", "0.4.9")).toBe(1);
      expect(W.compareSemver("0.4.03", "0.4.9")).toBeNull();
    });
    // Spec: batch 4 item 3 — at confirm the commit, both mains and the live version are read afresh
    it("recomputeFresh reads everything again: same inputs give the same bytes and versions; a moved main or live version, or rewritten platform main, is caught", async () => {
      const w = world(); const c = cfgOf(w);
      const p = await W.prepareSigning(c, argsOf(w));
      expect(p.ok).toBe(true);
      const same = await W.recomputeFresh(c, { sha: w.sha, version: w.version });
      expect(same).toEqual({ ok: true, served: p.served, mainVersion: "0.4.1", liveVersion: "0.4.2" });
      // the live version moved: the fresh check refuses (the version is no longer newer)
      expect(await W.recomputeFresh({ ...c, fetchImpl: liveFetch("0.4.3") }, { sha: w.sha, version: w.version })).toMatchObject({ ok: false, reason: expect.stringMatching(/not newer than 0\.4\.3, which is live/) });
      // the live version moved but is still older: the versions differ from the card's, which the book refuses
      const moved = await W.recomputeFresh({ ...c, fetchImpl: liveFetch("0.4.2") }, { sha: w.sha, version: w.version });
      expect(moved.ok && moved.liveVersion).toBe("0.4.2");
      // main's signed version moved on the origin
      const { g, app } = w;
      g(app.seed, "checkout", "-q", "main"); fs.writeFileSync(path.join(app.seed, "public/claude-code-bridge.sig.json"), JSON.stringify({ version: "0.4.2" })); g(app.seed, "commit", "-qam", "signed 0.4.2"); g(app.seed, "push", "-q", "origin", "main");
      const fresh = await W.recomputeFresh(c, { sha: w.sha, version: w.version });
      expect(fresh.ok && fresh.mainVersion).toBe("0.4.2"); // read afresh, not from the card
      // the platform main is rewritten so SOURCE is no longer on it
      g(w.platform.seed, "reset", "-q", "--hard", "HEAD~1"); fs.writeFileSync(path.join(w.platform.seed, "n.txt"), "n\n"); g(w.platform.seed, "add", "."); g(w.platform.seed, "commit", "-qm", "rw"); g(w.platform.seed, "push", "-qf", "origin", "main");
      expect(await W.recomputeFresh(c, { sha: w.sha, version: w.version })).toMatchObject({ ok: false, reason: expect.stringMatching(/not on GilbPlatformCode main/) });
    });
    it("a hash the agent names must equal the bridge's own; arguments are checked before git is touched", async () => {
      const w = world(); const exp = sha256Hex(expectedBytes(w));
      expect((await prep(w, {}, argsOf(w, { sha256: exp }))).ok).toBe(true);
      await refused(w, /not the hash the bridge worked out/, {}, argsOf(w, { sha256: "0".repeat(64) }));
      const calls = [];
      for (const bad of [{ sha: "abc" }, { branch: "--upload-pack=x" }, { version: "latest" }, { sha256: "zz" }]) {
        const r = await W.prepareSigning(cfgOf(w, {}, { spawnImpl: (f, a, o) => { calls.push(a); return spawn(f, a, o); } }), argsOf(w, bad));
        expect(r.ok).toBe(false);
      }
      expect(calls).toEqual([]);
    });
    it("a commit the origin does not have is refused at the fetch", async () => {
      const w = world();
      await refused(w, /could not fetch the commit/, {}, argsOf(w, { sha: "1".repeat(40) }));
    });
  });
});

describe("reading git objects: only plain files, capped", () => {
  /** Makes `file` a symlink (120000) or a submodule entry (160000) in the pull-request commit. */
  const asMode = (file, mode) => ({ g, seed }) => {
    const oid = mode === "160000" ? "1".repeat(40) : require("node:child_process").execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: seed, input: "elsewhere", encoding: "utf8" }).trim();
    g(seed, "rm", "-q", "--cached", file); fs.rmSync(path.join(seed, file), { force: true });
    g(seed, "update-index", "--add", "--cacheinfo", `${mode},${oid},${file}`);
  };
  it.each([
    ["a symlink for package-lock.json", "package-lock.json", "120000"],
    ["a symlink for the keys file", "bridge-update-keys.json", "120000"],
    ["a submodule for the keys file", "bridge-update-keys.json", "160000"],
    ["a symlink for SOURCE", `${VENDOR_DIR}/SOURCE`, "120000"],
    ["a submodule for the lock", "package-lock.json", "160000"],
  ])("%s is refused", async (_n, file, mode) => {
    await refused(world({ mutate: asMode(file, mode) }), /not a plain file|is missing|could not be/);
  });
  it("the vendored tarball as a symlink is refused", async () => {
    await refused(world({ mutate: (h) => asMode(`${VENDOR_DIR}/kaigilb-gilbplatformcode-claude-code-bridge-0.4.3.tgz`, "120000")(h) }), /not a plain file/);
  });
  it("a folder on the way that is a symlink makes the file missing, not followed", async () => {
    await refused(world({ mutate: ({ g, seed }) => {
      const oid = require("node:child_process").execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: seed, input: "/", encoding: "utf8" }).trim();
      g(seed, "rm", "-q", "-r", "--cached", "vendor"); fs.rmSync(path.join(seed, "vendor"), { recursive: true, force: true });
      g(seed, "update-index", "--add", "--cacheinfo", `120000,${oid},vendor`);
    } }), /missing|not a plain file/);
  });
  it("a blob over the cap is refused before it is read", async () => {
    const w = world(); const c = cfgOf(w);
    expect((await W.fetchCommit(c, w.sha)).ok).toBe(true);
    const r = await W.readBlob(c, c.repoDir, w.sha, "package-lock.json", 10);
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/bigger than/) });
    expect((await W.readBlob(c, c.repoDir, w.sha, "package-lock.json")).ok).toBe(true);
    expect(await W.readBlob(c, c.repoDir, w.sha, "no/such/file")).toMatchObject({ ok: false });
  });
});

describe("the tarball in memory", () => {
  const WANT = ["package/bridge/bridge.mjs", "package/bridge/vite-plugin.mjs", "package/package.json"];
  const read = (entries, o) => W.readTar(makeTgz(entries, o), WANT);
  const good = () => packageEntries();
  const e = (name, o = {}) => tarEntry({ name, data: "x", ...o });
  it("reads the three files, lists every regular file in `all`, and a folder entry is fine", () => {
    const r = read([...good(), tarEntry({ name: "package/", type: "5" }), tarEntry({ name: "package/src/a.txt", data: "y" })]);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect([...r.files.keys()].sort()).toEqual([...WANT].sort());
    expect([...r.all.keys()].sort()).toEqual(["package/README.md", "package/bridge/bridge.mjs", "package/bridge/vite-plugin.mjs", "package/package.json", "package/src/a.txt"]);
    expect(r.files.get("package/bridge/bridge.mjs").toString()).toBe(bridgeText());
  });
  // Spec: B1.3 — refuse `..`, absolute paths, links, duplicates, pax path overrides; cap sizes
  it.each([
    ["a .. segment", [...good(), e("package/../evil")], /file name/],
    // Spec: R2-3 — exact POSIX ustar only; no prefix field; names judged as a case-insensitive, normalising file system would
    ["any name in the prefix field", [...good(), e("x", { prefix: "package/y" })], /prefix field/],
    ["a .. segment in the prefix", [...good(), e("x", { prefix: "package/../y" })], /prefix field/],
    ["GNU ustar magic", [...good(), e("package/z", { magic: "ustar " })], /POSIX ustar/],
    ["a wrong ustar version", [...good(), tarEntry({ name: "package/z", data: "x", magic: "ustar\0" })].map((b, i, a) => { if (i === a.length - 1) { b[263] = 0x30; b[264] = 0x31; let sum = 0; b.fill(0x20, 148, 156); for (let k = 0; k < 512; k++) sum += b[k]; b.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, 8, "latin1"); } return b; }), /POSIX ustar/],
    ["a case-variant duplicate of a wanted file", [...good(), e("package/Bridge/Bridge.mjs")], /twice/],
    ["an upper-case duplicate", [...good(), e("package/BRIDGE/BRIDGE.MJS")], /twice/],
    ["a trailing dot", [...good(), e("package/bridge/bridge.mjs.")], /file name/],
    ["a trailing space", [...good(), e("package/bridge/bridge.mjs ")], /file name/],
    ["a trailing dot on a folder in the path", [...good(), e("package/bridge./x")], /file name/],
    ["a colon (an NTFS stream)", [...good(), e("package/bridge/bridge.mjs:evil")], /file name/],
    ["a control character", [...good(), e("package/a\u0001b")], /file name/],
    ["an absolute path", [...good(), e("/etc/evil")], /file name/],
    ["a drive path", [...good(), e("C:/evil")], /file name/],
    ["a backslash", [...good(), e("package\\evil")], /file name/],
    ["a name outside package/", [...good(), e("other/x")], /file name/],
    ["a symlink", [...good(), e("package/l", { type: "2", linkname: "/etc/passwd" })], /link/],
    ["a hard link", [...good(), e("package/l", { type: "1", linkname: "package/package.json" })], /link/],
    ["a duplicate wanted name", [...good(), e("package/bridge/bridge.mjs")], /twice/],
    ["a duplicate other name", [...good(), e("package/a"), e("package/a")], /twice/],
    ["a pax path override", [e("package/PaxHeader", { type: "x" }), ...good()], /path override/],
    ["a pax global header", [e("pax_global_header", { type: "g" }), ...good()], /path override/],
    ["a GNU long name", [e("package/././@LongLink", { type: "L" }), ...good()], /path override/],
    ["a device", [...good(), e("package/dev", { type: "3" })], /not a file or folder/],
    ["a bad header checksum", [...good(), e("package/z", { badChecksum: true })], /damaged header/],
    ["a non-ustar header", [...good(), e("package/z", { magic: "\0\0\0\0\0\0" })], /POSIX ustar/],
    ["a wanted file that is a folder", [...good().slice(0, 2), tarEntry({ name: "package/bridge/bridge.mjs", type: "5" })], /folder/],
  ])("refuses %s", (_n, entries, re) => {
    const r = read(entries);
    expect(r).toMatchObject({ ok: false });
    expect(r.reason).toMatch(re);
  });
  it("refuses data after the end marker, a missing wanted file, a cut-short archive and something that is not gzip", () => {
    expect(read(good(), { trailing: Buffer.concat([Buffer.alloc(0), e("package/bridge/bridge.mjs")]) }).reason).toMatch(/after its end marker/);
    expect(read(good().slice(0, 3)).reason).toMatch(/vite-plugin\.mjs is not in/);
    expect(W.readTar(Buffer.from("not gzip at all"), WANT).reason).toMatch(/not a valid gzip/);
    const zlib = require("node:zlib");
    const raw = zlib.gunzipSync(makeTgz(good()));
    expect(W.readTar(zlib.gzipSync(raw.subarray(0, 700)), WANT).ok).toBe(false);
    expect(W.readTar(zlib.gzipSync(Buffer.alloc(0)), WANT).reason).toMatch(/not in the vendored package/);
  });
  it("refuses an oversize wanted file and a package that unpacks beyond the cap (made of zeros, so it is small on disk)", () => {
    const big = packageEntries({ bridge: Buffer.alloc(W.TAR_FILE_CAP + 1).toString("latin1") });
    expect(read(big).reason).toMatch(/bigger than the bridge reads/);
    const huge = [...good(), tarEntry({ name: "package/big.bin", data: Buffer.alloc(W.TAR_CAP + 1024) })];
    const gz = makeTgz(huge);
    expect(gz.length).toBeLessThan(200_000);
    expect(W.readTar(gz, WANT).reason).toMatch(/more than the bridge allows/);
  });
  it("end to end: a hostile archive in the pull request is refused and nothing is signed", async () => {
    const w = world({ tgz: makeTgz([...good(), e("package/../evil")]) });
    await refused(w, /file name/);
  });
});

describe("F7: a hung or noisy git is stopped with its whole process group", () => {
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const fakeGit = (body) => { const f = path.join(T(), "fakegit.sh"); fs.writeFileSync(f, `#!/bin/sh\n${body}\n`); fs.chmodSync(f, 0o755); return f; };
  const waitDead = async (pid) => { for (let i = 0; i < 40 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50)); return !alive(pid); };
  it.skipIf(!posix)("a git that hangs, with a helper it started, is killed with the helper after the timeout", async () => {
    const pidFile = path.join(T(), "helper.pid");
    const run = W.realGit(spawn, { homeDir: path.join(T(), "h"), gitPath: fakeGit(`sleep 30 &\necho $! > "${pidFile}"\nwait`), timeoutMs: 300 });
    const t0 = Date.now();
    const r = await run(["status"], {});
    expect(r).toMatchObject({ code: -1, timedOut: true });
    expect(Date.now() - t0).toBeLessThan(5000);
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    expect(pid).toBeGreaterThan(1);
    expect(await waitDead(pid)).toBe(true);
  });
  it.skipIf(!posix)("a git that prints more than allowed is stopped, helper included", async () => {
    const pidFile = path.join(T(), "helper2.pid");
    const run = W.realGit(spawn, { homeDir: path.join(T(), "h2"), gitPath: fakeGit(`sleep 30 &\necho $! > "${pidFile}"\nhead -c 3000000 /dev/zero\nwait`), timeoutMs: 20_000 });
    const r = await run(["status"], { maxOut: 1000 });
    expect(r).toMatchObject({ code: -1, tooBig: true });
    expect(await waitDead(Number(fs.readFileSync(pidFile, "utf8")))).toBe(true);
  });
  it("a git that cannot start gives code -1, not a throw", async () => {
    const r = await W.realGit(spawn, { homeDir: path.join(T(), "h3"), gitPath: path.join(T(), "no-such-git") })(["status"], {});
    expect(r.code).toBe(-1);
  });
});

describe("R2-4: git by absolute path, more flags, a size cap", () => {
  // Spec: R3-3 — /usr/bin/git only; the binary and every folder above it must be root's and closed to group and others
  it("resolveGit: the one fixed path, only when it and every folder above it are root's and not group or world writable", () => {
    expect(W.GIT_PATHS).toEqual(["/usr/bin/git"]);
    expect(W.GIT_PATH_ENV).toBe("/usr/bin:/bin");
    const root = (mode = 0o755) => ({ uid: 0, mode });
    const ok = (p) => W.gitUntrusted(p, { realpath: (x) => x, stat: () => root() });
    expect(ok("/usr/bin/git")).toBeNull();
    expect(W.resolveGit({ exists: () => true, untrusted: () => null })).toEqual({ path: "/usr/bin/git", reason: "" });
    const r = W.resolveGit({ exists: () => false });
    expect(r.path).toBeNull(); expect(r.reason).toMatch(/\/usr\/bin\/git does not exist/);
    expect(W.resolveGit({ exists: () => true, candidates: ["git", "./git", "~/bin/git"] }).path).toBeNull(); // only absolute paths
    // no Homebrew or /usr/local fallback, even when they exist
    expect(W.resolveGit({ exists: (p) => p !== "/usr/bin/git", untrusted: () => null }).path).toBeNull();
    // ownership and writability of the binary and each folder above it
    const by = (bad, how) => W.gitUntrusted("/usr/bin/git", { realpath: (x) => x, stat: (d) => (d === bad ? how : root()) });
    expect(by("/usr/bin/git", { uid: 501, mode: 0o755 })).toBe("/usr/bin/git is not owned by root");
    expect(by("/usr/bin", { uid: 0, mode: 0o775 })).toBe("/usr/bin can be written by group or others");
    expect(by("/usr", { uid: 0, mode: 0o757 })).toBe("/usr can be written by group or others");
    expect(by("/", { uid: 501, mode: 0o755 })).toBe("/ is not owned by root");
    expect(W.resolveGit({ exists: () => true, untrusted: (p) => W.gitUntrusted(p, { realpath: (x) => x, stat: (d) => (d === "/usr/bin" ? { uid: 501, mode: 0o755 } : root()) }) })).toMatchObject({ path: null, reason: expect.stringContaining("/usr/bin is not owned by root") });
    // the link is followed first: a git that is a link into a user-writable folder is judged by where it really is
    expect(W.gitUntrusted("/usr/bin/git", { realpath: () => "/opt/homebrew/bin/git", stat: (d) => (d.startsWith("/opt/homebrew") ? { uid: 501, mode: 0o775 } : root()) })).toMatch(/\/opt\/homebrew\/bin\/git is not owned by root/);
    expect(W.gitUntrusted("/x/git", { realpath: () => { throw new Error("no"); } })).toMatch(/cannot be resolved/);
  });
  it.skipIf(process.platform !== "darwin")("on this Mac /usr/bin/git passes the real check", () => {
    expect(W.gitUntrusted("/usr/bin/git")).toBeNull();
    expect(W.resolveGit().path).toBe("/usr/bin/git");
  });
  it("the runner runs the path it is given, with exactly the PATH it is given, and the extra flags", async () => {
    const w = world(); const calls = [];
    const spy = (f, a, o) => { calls.push({ f, a, o }); return spawn(f, a, o); };
    const gitPath = fs.existsSync("/usr/bin/git") ? "/usr/bin/git" : null;
    const homeDir = path.join(w.tmp, "h");
    const run = W.realGit(spy, { homeDir, gitPath: gitPath ?? "git", pathEnv: "/usr/bin:/bin", allowFile: true });
    await run(["--version"], {});
    expect(calls[0].f).toBe(gitPath ?? "git");
    expect(calls[0].o.env.PATH).toBe("/usr/bin:/bin");
    for (const flag of ["gc.auto=0", "maintenance.auto=false", "fetch.fsckObjects=true", "transfer.fsckObjects=true"]) expect(calls[0].a, flag).toContain(flag);
    const inherit = W.realGit(spy, { homeDir, allowFile: true });
    await inherit(["--version"], {});
    expect(calls[1].o.env.PATH).toBe(process.env.PATH);
  });
  it("the fetches are watched against the size caps (app 200 MB, platform 400 MB); a fetch that is too big is refused and its cache removed", async () => {
    const w = world(); const seen = [];
    const real = cfgOf(w).run;
    const run = async (args, o) => { if (args.includes("fetch")) { seen.push(o.watch); return { code: -1, out: Buffer.alloc(0), stderr: "", tooBig: true }; } return real(args, o); };
    const cfg = cfgOf(w, { run });
    const r = await W.prepareSigning(cfg, argsOf(w));
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/could not fetch the commit \(it is bigger than the bridge fetches\)/) });
    expect(seen).toEqual([{ dir: cfg.repoDir, maxBytes: 200 * 1024 * 1024 }]);
    expect(fs.existsSync(cfg.repoDir)).toBe(false);
    const run2 = async (args, o) => { if (args.includes("fetch") && o.watch?.dir === cfg.platformDir) { seen.push(o.watch); return { code: -1, out: Buffer.alloc(0), stderr: "", tooBig: true }; } return real(args, o); };
    const cfg2 = cfgOf(w, { run: run2 });
    const r2 = await W.prepareSigning(cfg2, argsOf(w));
    expect(r2.reason).toMatch(/could not fetch GilbPlatformCode main \(it is bigger than the bridge fetches\)/);
    expect(seen.at(-1)).toEqual({ dir: cfg.platformDir, maxBytes: 400 * 1024 * 1024 });
    expect(fs.existsSync(cfg.platformDir)).toBe(false);
  });
  // Spec: F5 (tester round 2) — a hung fetch does not hold the request for minutes
  it("the app fetch and a later platform fetch time out at 60 s with a plain sentence; only the platform's first fetch may take longer", async () => {
    expect(W.FETCH_TIMEOUT_MS).toBe(60_000);
    const w = world(); const real = cfgOf(w).run; const timeouts = [];
    const hang = async (args, o) => { if (args.includes("fetch")) { timeouts.push(o.timeoutMs); return { code: -1, out: Buffer.alloc(0), stderr: "", timedOut: true }; } return real(args, o); };
    const r = await W.prepareSigning(cfgOf(w, { run: hang }), argsOf(w));
    expect(r).toEqual({ ok: false, reason: "could not fetch the commit (the repository did not answer in time)" });
    expect(timeouts).toEqual([60_000]);
    // the app fetch works; the platform's FIRST fetch hangs (longer allowance), a LATER one hangs (60 s)
    const w2 = world(); timeouts.length = 0;
    const real2 = cfgOf(w2).run; // the runner of this world (its own git home folder)
    const hangPlatform = async (args, o) => { if (args.includes("fetch") && o.watch?.dir.endsWith("platform.git")) { timeouts.push(o.timeoutMs); return { code: -1, out: Buffer.alloc(0), stderr: "", timedOut: true }; } return real2(args, o); };
    const r2 = await W.prepareSigning(cfgOf(w2, { run: hangPlatform }), argsOf(w2));
    expect(r2.reason).toBe("could not fetch GilbPlatformCode main (the repository did not answer in time)");
    expect(timeouts).toEqual([300_000]);
    const ok = await W.prepareSigning(cfgOf(w2), argsOf(w2)); // a good fetch gives main to the cache
    expect(ok.ok).toBe(true);
    timeouts.length = 0;
    const r3 = await W.prepareSigning(cfgOf(w2, { run: hangPlatform }), argsOf(w2));
    expect(r3.reason).toBe("could not fetch GilbPlatformCode main (the repository did not answer in time)");
    expect(timeouts).toEqual([60_000]);
  });
  it.skipIf(!posix)("the watchdog kills a git whose cache folder grows past the cap (git has no size limit of its own for a fetch)", async () => {
    const watch = path.join(T(), "cache"); fs.mkdirSync(watch);
    const script = path.join(T(), "grow.sh"); fs.writeFileSync(script, `#!/bin/sh\nhead -c 3000000 /dev/zero > "${watch}/pack"\nsleep 30\n`); fs.chmodSync(script, 0o755);
    const run = W.realGit(spawn, { homeDir: path.join(T(), "hh"), gitPath: script, timeoutMs: 30_000 });
    const t0 = Date.now();
    const r = await run(["fetch"], { watch: { dir: watch, maxBytes: 1_000_000 } });
    expect(r).toMatchObject({ code: -1, tooBig: true });
    expect(Date.now() - t0).toBeLessThan(10_000);
    expect(W.dirBytes(watch, 1e12)).toBe(3_000_000);
    expect(W.dirBytes(watch, 1000)).toBeGreaterThan(1000); // stops counting once past the cap
  });
});

describe("R2-5: the second ask is a confirm button, in every text", () => {
  it("no code comment, tool text or message says the person types it", () => {
    for (const f of ["signBook.ts", "signConfirm.ts", "signCommit.ts", "signer.ts", "bridge.ts"]) {
      const src = fs.readFileSync(new URL(`./${f}`, import.meta.url), "utf8");
      const hits = src.split("\n").filter((l) => /(person|user) types|types (its|those|them|it) (first|back|on the page|8)|typed confirmation|typed (characters|text|8)|type the first 8|the typed /i.test(l));
      expect(hits, f).toEqual([]);
    }
    const bridgeSrc = fs.readFileSync(new URL("./bridge.ts", import.meta.url), "utf8");
    expect(bridgeSrc).toContain("the person confirms with a second click on a button that names the version and the first 8 characters of the hash");
  });
});

describe("R3-5: the cache lock is taken over atomically", () => {
  const stale = (cfg) => ({ ...cfg, now: () => Date.now() + 16 * 60 * 1000 });
  it("a stale cache lock is moved aside and replaced; nothing is left behind", async () => {
    const w = world(); const cfg = stale(cfgOf(w));
    fs.mkdirSync(path.dirname(cfg.repoDir), { recursive: true });
    fs.writeFileSync(`${cfg.repoDir}.lock`, "");
    const r = await W.fetchCommit(cfg, w.sha);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(fs.readdirSync(path.dirname(cfg.repoDir)).filter((n) => n.includes(".stale-") || n.endsWith(".lock"))).toEqual([]);
  });
  it("two takeovers race: the one that lost has moved the winner's FRESH lock, puts it back and refuses; the winner's lock stays", async () => {
    const w = world(); const cfg = stale(cfgOf(w)); const lock = `${cfg.repoDir}.lock`;
    fs.mkdirSync(path.dirname(lock), { recursive: true }); fs.writeFileSync(lock, "");
    const old = new Date(Date.now() - 3_600_000); fs.utimesSync(lock, old, old);
    const real = fs.renameSync; let raced = false;
    vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
      if (!raced && from === lock) { raced = true; fs.unlinkSync(lock); fs.writeFileSync(lock, "winner"); const t = new Date(Date.now() + 5000); fs.utimesSync(lock, t, t); }
      return real(from, to);
    });
    const r = await W.fetchCommit(cfg, w.sha);
    expect(r).toEqual({ ok: false, reason: "another signing step is using the cache; try again in a minute" });
    expect(fs.readFileSync(lock, "utf8")).toBe("winner");
    expect(fs.readdirSync(path.dirname(lock)).filter((n) => n.includes(".stale-"))).toEqual([]);
  });
});

describe("R3-6: the cache's own git config holds only what the bridge wrote", () => {
  const BAD = [
    ["a url rewrite", '[url "file:///elsewhere/"]\n\tinsteadOf = https://x.example.test/\n'], ["an include", "[include]\n\tpath = /somewhere/config\n"], ["http settings", "[http]\n\tsslVerify = false\n"],
    ["a credential helper", "[credential]\n\thelper = /bin/x\n"], ["a hooks path", "[core]\n\thooksPath = /somewhere\n"], ["an ssh command", "[core]\n\tsshCommand = /bin/x\n"],
    ["a proxy on the origin", '[remote "origin"]\n\tproxy = http://127.0.0.1:1\n'], ["an alias", "[alias]\n\tfetch = !/bin/x\n"], ["an extension", "[extensions]\n\tworktreeConfig = true\n"],
    ["a second remote", '[remote "other"]\n\turl = /x\n'], ["a changed fetch refspec", '[remote "origin"]\n\tfetch = +refs/*:refs/*\n'],
  ];
  it("a clean cache passes again and again", async () => {
    const w = world(); const c = cfgOf(w);
    expect((await prep(w)).ok).toBe(true);
    expect((await W.prepareSigning(c, argsOf(w))).ok).toBe(true);
  });
  it.each(BAD)("%s in the app cache's config: refused, and the cache is removed", async (_n, snippet) => {
    const w = world(); const c = cfgOf(w);
    expect((await W.prepareSigning(c, argsOf(w))).ok).toBe(true);
    fs.appendFileSync(path.join(c.repoDir, "config"), snippet);
    const r = await W.prepareSigning(c, argsOf(w));
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/signing cache's own configuration was changed .* it was removed/);
    expect(fs.existsSync(c.repoDir)).toBe(false);
    expect((await W.prepareSigning(c, argsOf(w))).ok).toBe(true); // the next request builds a clean one
  });
  it("the same for the platform cache", async () => {
    const w = world(); const c = cfgOf(w);
    expect((await W.prepareSigning(c, argsOf(w))).ok).toBe(true);
    fs.appendFileSync(path.join(c.platformDir, "config"), "[http]\n\tsslVerify = false\n");
    const r = await W.prepareSigning(c, argsOf(w));
    expect(r.reason).toMatch(/GilbPlatformCode: the signing cache's own configuration was changed/);
    expect(fs.existsSync(c.platformDir)).toBe(false);
  });
  it("unexpectedConfig reads the -z list format and checks the values that matter", () => {
    const ok = "core.repositoryformatversion\n0\0core.filemode\ntrue\0core.bare\ntrue\0core.ignorecase\ntrue\0remote.origin.url\nU\0remote.origin.fetch\n+refs/heads/*:refs/remotes/origin/*\0";
    expect(W.unexpectedConfig(ok, "U")).toBeNull();
    expect(W.unexpectedConfig(ok.replace("core.bare\ntrue", "core.bare\nfalse"), "U")).toMatch(/core\.bare/);
    expect(W.unexpectedConfig(ok, "OTHER")).toMatch(/origin/);
    expect(W.unexpectedConfig(ok + "http.proxy\nx\0", "U")).toMatch(/unexpected setting http\.proxy/);
  });
});

describe("T8: folder entries", () => {
  const WANT = ["package/bridge/bridge.mjs", "package/bridge/vite-plugin.mjs", "package/package.json"];
  const read = (extra) => W.readTar(makeTgz([...packageEntries(), ...extra]), WANT);
  it.each(["package", "package/bridge", "package/src"])("accepts the folder %s", (d) => { expect(read([tarEntry({ name: `${d}/`, type: "5" })]).ok).toBe(true); });
  it.each(["package/node_modules", "package/.git", "package/bridge/x", "package/other"])("refuses the folder %s", (d) => {
    expect(read([tarEntry({ name: `${d}/`, type: "5" })])).toEqual({ ok: false, reason: "the vendored package has a folder the bridge does not accept" });
  });
});

describe("build constraints", () => {
  // Spec: the build inlines signCommit.ts: only fs, path, crypto and zlib imports (zlib is the one the allow-list gained), parses after the stripping
  it("imports only fs, path, crypto and zlib as values and parses after the stripping", async () => {
    const ts = (await import("typescript")).default;
    let js = ts.transpileModule(fs.readFileSync(new URL("./signCommit.ts", import.meta.url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
    expect([...js.matchAll(/^import\s[^;]*?from\s+"([^"]+)";/gm)].map((m) => m[1]).sort()).toEqual(["node:crypto", "node:fs", "node:path", "node:zlib"]);
    js = js.replace(/^import\s[^;]*?;[ \t]*\n/gm, "").replace(/^export (?=(?:async |const |let |var |function|class |enum ))/gm, "");
    expect(/^(import|export) /m.test(js)).toBe(false);
    const names = Object.keys(W);
    const f = new Function("fs", "path", "crypto", "zlib", js + `\nreturn { ${names.join(", ")} };`);
    expect(Object.keys(f(fs, path, (await import("node:crypto")).default, (await import("node:zlib")).default)).sort()).toEqual([...names].sort());
  });
  it("never imports child_process or starts anything itself", () => {
    const src = fs.readFileSync(new URL("./signCommit.ts", import.meta.url), "utf8");
    expect(src).not.toMatch(/^import (?!type)[^;]*from "node:child_process"/m);
    expect(src).not.toMatch(/(?<![.\w])(exec|execFile|execSync|spawn|fork)\(/);
  });
});

void os;
