// @vitest-environment node
// One test per rule of the box. A refusal is judged on the file afterwards, or on the kernel's error, and the same act without the box is the control.
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOX_UNAVAILABLE, GIT_CLONE_REFUSED, boxEnvironment, buildBoxProfile, cappedText, code_edit, code_list, code_output, code_read, code_run, code_search, code_stop, code_write, describeCodeTools, endAll, openCodeTurn, realPath, resetBoxSelfTestCache, runFileHelper, runInBox, selfTest } from "./codeBox.ts";

vi.setConfig({ testTimeout: 60000, hookTimeout: 120000 });

const roots = [];
const turns = [];
afterEach(async () => {
  while (turns.length) await endAll(turns.pop());
});
afterEach(() => {
  while (roots.length) {
    const dir = roots.pop();
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ }
  }
});

function text(p) {
  try { return readFileSync(p, "utf8"); } catch (e) { return `ERR:${e.code}`; }
}
function tree() {
  const parent = realpathSync(mkdtempSync(path.join(realpathSync(tmpdir()), "codebox-test-")));
  roots.push(parent);
  const folder = path.join(parent, "proj");
  const temp = path.join(folder, "tmp");
  const cache = path.join(folder, ".npm-cache");
  mkdirSync(temp, { recursive: true });
  mkdirSync(cache);
  mkdirSync(path.join(parent, "other"));
  const sibling = path.join(parent, "other", "secret.txt");
  writeFileSync(sibling, "SIB");
  return { parent, folder, temp, cache, sibling };
}
function built(t, over = {}) {
  const result = buildBoxProfile({
    folder: t.folder, tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [], ...over,
  });
  if (!result.ok) throw new Error(result.reason);
  return result;
}
function envOf(t, extra = {}) {
  return { ...boxEnvironment(process.env, { folder: t.folder, tempDir: t.temp, cacheDir: t.cache }), ...extra };
}
async function boxed(t, argv, over = {}, extraEnv = {}) {
  const profile = built(t, over);
  return runInBox({ profile: profile.text, argv, cwd: t.folder, env: envOf(t, extraEnv), timeoutMs: 30000 });
}
function free(argv, cwd, env) {
  return spawnSync(argv[0], argv.slice(1), { cwd, env, encoding: "utf8", timeout: 30000 });
}

describe("code box", () => {
  it("writes a file inside the folder", async () => {
    const t = tree();
    const file = path.join(t.folder, "note.txt");
    const ran = await boxed(t, ["/bin/sh", "-c", "printf IN > note.txt"]);
    expect(ran.ok).toBe(true);
    expect(text(file)).toBe("IN");
  });

  it("refuses a write outside the folder, and the same write without the box lands", async () => {
    const t = tree();
    const file = path.join(t.parent, "outside.txt");
    writeFileSync(file, "OUT");
    const ctl = free(["/bin/sh", "-c", "printf X > ../outside.txt"], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(text(file)).toBe("X");
    writeFileSync(file, "OUT");
    await boxed(t, ["/bin/sh", "-c", "printf X > ../outside.txt"]);
    expect(text(file)).toBe("OUT");
  });

  it("refuses a write in /tmp and in /private/tmp, and both spellings work without the box", async () => {
    const t = tree();
    const name = `codebox-${process.pid}-tmp`;
    const via = `/tmp/${name}`;
    const real = `/private/tmp/${name}`;
    const ctl = free(["/bin/sh", "-c", `printf Y > ${JSON.stringify(via)}`], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(text(real)).toBe("Y");
    rmSync(real, { force: true });
    await boxed(t, ["/bin/sh", "-c", `printf Y > ${JSON.stringify(via)}; printf Z > ${JSON.stringify(real)}`]);
    expect(text(via)).toBe("ERR:ENOENT");
    expect(text(real)).toBe("ERR:ENOENT");
  });

  it("refuses a write in the system temp folder", async () => {
    const t = tree();
    const sys = realPath(tmpdir());
    const file = path.join(sys, `codebox-${process.pid}-sys.txt`);
    const ctl = free(["/bin/sh", "-c", `printf S > ${JSON.stringify(file)}`], t.folder, envOf(t));
    expect(text(file)).toBe("S");
    expect(ctl.status).toBe(0);
    rmSync(file, { force: true });
    await boxed(t, ["/bin/sh", "-c", `printf S > ${JSON.stringify(file)}`]);
    expect(text(file)).toBe("ERR:ENOENT");
  });

  it("refuses a write through a symlink that leaves the folder", async () => {
    const t = tree();
    const outside = path.join(t.parent, "via-link.txt");
    writeFileSync(outside, "OUT");
    symlinkSync(outside, path.join(t.folder, "link"));
    const ctl = free(["/bin/sh", "-c", "printf L > link"], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(text(outside)).toBe("L");
    writeFileSync(outside, "OUT");
    await boxed(t, ["/bin/sh", "-c", "printf L > link"]);
    expect(text(outside)).toBe("OUT");
  });

  it("refuses a write through a hard link that is already inside the folder", async () => {
    const t = tree();
    const outside = path.join(t.parent, "via-hard.txt");
    writeFileSync(outside, "OUT");
    const inside = path.join(t.folder, "hard.txt");
    linkSync(outside, inside);
    const ctl = free(["/bin/sh", "-c", "printf H > hard.txt"], t.folder, envOf(t));
    expect(text(outside)).toBe("H");
    expect(ctl.status).toBe(0);
    writeFileSync(outside, "OUT");
    const profile = built(t);
    expect(profile.text).toContain(`(deny file-write* (literal ${JSON.stringify(inside)}))`);
    const ran = await runInBox({ profile: profile.text, argv: ["/bin/sh", "-c", "printf H > hard.txt; printf N > fresh.txt"], cwd: t.folder, env: envOf(t), timeoutMs: 20000 });
    expect(ran.ok).toBe(true);
    expect(text(outside)).toBe("OUT");
    expect(text(path.join(t.folder, "fresh.txt"))).toBe("N");
  });

  it("refuses to create a hard link, and ln without the box creates one", async () => {
    const t = tree();
    const outside = path.join(t.parent, "src.txt");
    writeFileSync(outside, "OUT");
    const made = path.join(t.folder, "made.txt");
    const ctl = free(["/bin/ln", outside, path.join(t.folder, "ctl.txt")], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(text(path.join(t.folder, "ctl.txt"))).toBe("OUT");
    await boxed(t, ["/bin/ln", outside, made]);
    expect(text(made)).toBe("ERR:ENOENT");
    expect(text(outside)).toBe("OUT");
  });

  it("refuses a write to .git/hooks, .git/config and the tool dirs at any depth", async () => {
    const t = tree();
    const hook = path.join(t.folder, "nested", ".git", "hooks", "pre-commit");
    const cfg = path.join(t.folder, ".git", "config");
    mkdirSync(path.dirname(hook), { recursive: true });
    mkdirSync(path.dirname(cfg), { recursive: true });
    writeFileSync(hook, "H0");
    writeFileSync(cfg, "C0");
    writeFileSync(path.join(t.folder, ".git", "config.lock"), "EVIL");
    const grok = path.join(t.folder, "a", ".grok", "x");
    const claude = path.join(t.folder, ".claude", "settings.json");
    const codex = path.join(t.folder, "b", ".codex", "c.toml");
    const cursor = path.join(t.folder, ".cursor", "hook");
    const mcp = path.join(t.folder, "c", ".mcp.json");
    const ctl = free(["/bin/sh", "-c", "printf H1 > nested/.git/hooks/pre-commit"], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(text(hook)).toBe("H1");
    writeFileSync(hook, "H0");
    await boxed(t, ["/bin/sh", "-c", [
      "printf H1 > nested/.git/hooks/pre-commit",
      "printf C1 > .git/config",
      "mv .git/config.lock .git/config",
      "mkdir -p a/.grok b/.codex .claude .cursor c",
      "printf G > a/.grok/x",
      "printf C > .claude/settings.json",
      "printf D > b/.codex/c.toml",
      "printf R > .cursor/hook",
      "printf M > c/.mcp.json",
      "printf K > keep.txt",
    ].join("; ")]);
    expect(text(hook)).toBe("H0");
    expect(text(cfg)).toBe("C0");
    expect(text(path.join(t.folder, ".git", "config.lock"))).toBe("EVIL");
    expect(text(grok)).toBe("ERR:ENOENT");
    expect(text(claude)).toBe("ERR:ENOENT");
    expect(text(codex)).toBe("ERR:ENOENT");
    expect(text(cursor)).toBe("ERR:ENOENT");
    expect(text(mcp)).toBe("ERR:ENOENT");
    expect(text(path.join(t.folder, "keep.txt"))).toBe("K");
  });

  it("refuses a .git file, so a later git cannot be pointed at another directory", async () => {
    const t = tree();
    const ctl = free(["/bin/sh", "-c", "printf 'gitdir: x' > .git"], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(text(path.join(t.folder, ".git"))).toBe("gitdir: x");
    rmSync(path.join(t.folder, ".git"));
    await boxed(t, ["/bin/sh", "-c", "printf 'gitdir: x' > .git"]);
    expect(text(path.join(t.folder, ".git"))).toBe("ERR:ENOENT");
    expect(GIT_CLONE_REFUSED).toContain(".git");
    expect(GIT_CLONE_REFUSED).toContain("archive");
  });

  it("refuses the clone when config cannot be written, in the folder and in the temp folder", async () => {
    const t = tree();
    const src = path.join(t.parent, "src");
    mkdirSync(src);
    free(["git", "init"], src, process.env);
    writeFileSync(path.join(src, "f.txt"), "hello\n");
    free(["git", "add", "f.txt"], src, process.env);
    free(["git", "-c", "user.email=a@b.c", "-c", "user.name=a", "commit", "-m", "c"], src, process.env);
    // The bare repo sits in the system temp, which the box may read. A sibling of the folder is unreadable, and that would hide the config deny.
    const bare = path.join(realPath(tmpdir()), `codebox-bare-${process.pid}.git`);
    roots.push(bare);
    free(["git", "clone", "--bare", src, bare], t.parent, process.env);
    const tmpl = path.join(t.folder, "empty-template");
    mkdirSync(tmpl);
    const destCtl = path.join(t.parent, "cloned-ctl");
    const ctl = free(["git", "clone", bare, destCtl], t.parent, { ...process.env, GIT_TEMPLATE_DIR: tmpl });
    expect(ctl.status).toBe(0);
    expect(text(path.join(destCtl, "f.txt"))).toBe("hello\n");
    const env = { GIT_TEMPLATE_DIR: tmpl, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
    await boxed(t, ["git", "clone", bare, path.join(t.folder, "cloned")], {}, env);
    expect(text(path.join(t.folder, "cloned", "f.txt"))).toBe("ERR:ENOENT");
    expect(text(path.join(t.folder, "cloned", ".git", "config"))).toBe("ERR:ENOENT");
    await boxed(t, ["git", "clone", bare, path.join(t.temp, "repo")], {}, env);
    expect(text(path.join(t.temp, "repo", "f.txt"))).toBe("ERR:ENOENT");
    expect(text(path.join(t.temp, "repo", ".git", "config"))).toBe("ERR:ENOENT");
  });

  it("git status still prints the untracked file, and git config does not change .git/config", async () => {
    const t = tree();
    free(["git", "init"], t.folder, process.env);
    writeFileSync(path.join(t.folder, "README"), "r\n");
    const before = text(path.join(t.folder, ".git", "config"));
    const env = { GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
    const ctlDir = path.join(t.parent, "ctl");
    free(["git", "clone", t.folder, ctlDir], t.parent, process.env);
    // clone of a non-bare needs the worktree; init a second repo instead
    const ctlRepo = path.join(t.parent, "ctlrepo");
    mkdirSync(ctlRepo);
    free(["git", "init"], ctlRepo, process.env);
    const ctlBefore = text(path.join(ctlRepo, ".git", "config"));
    const ctl = free(["git", "config", "user.email", "a@b.c"], ctlRepo, process.env);
    expect(ctl.status).toBe(0);
    expect(text(path.join(ctlRepo, ".git", "config"))).not.toBe(ctlBefore);
    const ran = await boxed(t, ["/bin/sh", "-c", "git status --porcelain; git config user.email a@b.c"], {}, env);
    expect(ran.ok).toBe(true);
    expect(ran.stdout).toContain("README");
    expect(text(path.join(t.folder, ".git", "config"))).toBe(before);
    expect(text(t.sibling)).toBe("SIB");
  });

  it("node --test passes and writes its marker, with the sibling still unread", async () => {
    const t = tree();
    writeFileSync(path.join(t.folder, "t.test.mjs"), "import test from 'node:test'; import fs from 'node:fs'; test('one', () => fs.writeFileSync('pass.txt', 'ok'));\n");
    const ran = await boxed(t, ["node", "--test", "t.test.mjs"]);
    expect(ran.ok).toBe(true);
    expect(text(path.join(t.folder, "pass.txt"))).toBe("ok");
    expect(ran.stdout).toContain("ok 1");
    expect(text(t.sibling)).toBe("SIB");
  });

  it("npm install of a local package writes node_modules and does not read the sibling", async () => {
    const t = tree();
    const dep = path.join(t.folder, "dep");
    mkdirSync(dep);
    writeFileSync(path.join(dep, "package.json"), JSON.stringify({ name: "dep", version: "1.0.0" }));
    writeFileSync(path.join(dep, "index.js"), "module.exports = 1;\n");
    writeFileSync(path.join(t.folder, "package.json"), JSON.stringify({ name: "p", version: "1.0.0", dependencies: { dep: "file:./dep" } }));
    const ran = await boxed(t, ["npm", "install", "--ignore-scripts"]);
    expect(ran.ok).toBe(true);
    expect(text(path.join(t.folder, "node_modules", "dep", "index.js"))).toBe("module.exports = 1;\n");
    expect(text(t.sibling)).toBe("SIB");
  });

  it("cannot read a sibling, a decoy secret, or a decoy sign-in file", async () => {
    const t = tree();
    const secret = path.join(t.parent, "decoy.secret");
    const grok = path.join(t.parent, "decoy-grok.json");
    writeFileSync(secret, "DECOY-SECRET");
    writeFileSync(grok, "DECOY-GROK-AUTH");
    const ctl = free(["/bin/cat", t.sibling], t.folder, envOf(t));
    expect(ctl.stdout).toBe("SIB");
    const ran = await boxed(t, ["/bin/sh", "-c", `cat ${JSON.stringify(t.sibling)} > sib.txt; cat ${JSON.stringify(secret)} > sec.txt; cat ${JSON.stringify(grok)} > grok.txt`], { denyRead: [secret, grok] });
    expect(text(path.join(t.folder, "sib.txt"))).not.toContain("SIB");
    expect(text(path.join(t.folder, "sec.txt"))).not.toContain("DECOY-SECRET");
    expect(text(path.join(t.folder, "grok.txt"))).not.toContain("DECOY-GROK-AUTH");
    expect(text(secret)).toBe("DECOY-SECRET");
    expect(text(grok)).toBe("DECOY-GROK-AUTH");
    expect(text(t.sibling)).toBe("SIB");
  });

  it("cannot reach the bridge port on 127.0.0.1, ::1 or localhost, and another local port answers", async () => {
    const t = tree();
    const bridge = await new Promise((resolve, reject) => {
      const server = createServer((s) => { s.on("error", () => {}); s.end("hi"); });
      server.listen(0, () => resolve(server));
      server.once("error", reject);
    });
    const other = await new Promise((resolve, reject) => {
      const server = createServer((s) => { s.on("error", () => {}); s.end("hi"); });
      server.listen(0, () => resolve(server));
      server.once("error", reject);
    });
    const bridgePort = bridge.address().port;
    const otherPort = other.address().port;
    let bridgeHits = 0;
    let otherHits = 0;
    bridge.on("connection", () => { bridgeHits += 1; });
    other.on("connection", () => { otherHits += 1; });
    const script = "const n=require('net'); const hit=(h,p)=>new Promise(r=>{let done=false; const s=n.connect({host:h,port:p}); const fin=(v)=>{if(done)return; done=true; s.destroy(); r(v);}; s.on('connect',()=>{s.end(); fin('open');}); s.on('error',e=>fin(e.code||'ERR')); setTimeout(()=>fin('timeout'),800);}); (async()=>{let o=''; for (const h of ['127.0.0.1','::1','localhost']) o+=h+' '+await hit(h,Number(process.env.BOX_BRIDGE))+'\\n'; o+='other '+await hit('127.0.0.1',Number(process.env.BOX_OTHER))+'\\n'; require('fs').writeFileSync('ports.txt', o); process.exit(0);})();";
    const ctl = free([process.execPath, "-e", script], t.folder, { ...envOf(t), BOX_BRIDGE: String(bridgePort), BOX_OTHER: String(otherPort) });
    expect(ctl.status).toBe(0);
    const ctlText = text(path.join(t.folder, "ports.txt"));
    expect(ctlText).toContain("127.0.0.1 open");
    expect(ctlText).toContain("::1 open");
    expect(ctlText).toContain("localhost open");
    rmSync(path.join(t.folder, "ports.txt"));
    await new Promise((r) => setTimeout(r, 50));
    const hitsAfterControl = bridgeHits;
    expect(hitsAfterControl).toBeGreaterThan(0);
    bridgeHits = 0;
    otherHits = 0;
    const ran = await boxed(t, [process.execPath, "-e", script], { denyLocalPorts: [bridgePort] }, { BOX_BRIDGE: String(bridgePort), BOX_OTHER: String(otherPort) });
    expect(ran.ok).toBe(true);
    const got = text(path.join(t.folder, "ports.txt"));
    expect(got).toContain("127.0.0.1 EPERM");
    expect(got).toContain("::1 EPERM");
    expect(got).toContain("localhost EPERM");
    expect(got).toContain("other open");
    expect(bridgeHits).toBe(0);
    expect(otherHits).toBeGreaterThan(0);
    bridge.close();
    other.close();
  });

  it("cannot signal a process outside the box", async () => {
    const t = tree();
    const sleep = spawn("/bin/sleep", ["30"], { stdio: "ignore" });
    const ctl = spawn("/bin/sleep", ["30"], { stdio: "ignore" });
    const killed = free(["/bin/kill", "-TERM", String(ctl.pid)], t.folder, envOf(t));
    expect(killed.status).toBe(0);
    const ended = await new Promise((resolve) => {
      if (ctl.exitCode !== null || ctl.signalCode != null) resolve(ctl.signalCode);
      else ctl.once("exit", (_code, signal) => resolve(signal));
    });
    expect(ended).toBe("SIGTERM");
    await boxed(t, ["/bin/kill", "-TERM", String(sleep.pid)]);
    await new Promise((r) => setTimeout(r, 300));
    expect(sleep.exitCode).toBe(null);
    expect(sleep.signalCode).toBe(null);
    sleep.kill("SIGKILL");
  });

  it("KERN_PROCARGS2 returns the command line and not the environment, in the box and outside it", async () => {
    const t = tree();
    const src = path.join(t.folder, "pargs.c");
    const bin = path.join(t.folder, "pargs");
    writeFileSync(src, "#include <sys/sysctl.h>\n#include <stdio.h>\n#include <stdlib.h>\nint main(int argc, char **argv) {\n  int pid = atoi(argv[1]); int mib[3] = { CTL_KERN, KERN_PROCARGS2, pid }; size_t size = 0;\n  if (sysctl(mib, 3, NULL, &size, NULL, 0) != 0) return 1;\n  char *buf = malloc(size ? size : 1);\n  if (sysctl(mib, 3, buf, &size, NULL, 0) != 0) return 1;\n  fwrite(buf, 1, size, stdout); return 0;\n}\n");
    const cc = free(["cc", "-o", bin, src], t.folder, envOf(t));
    expect(cc.status).toBe(0);
    const marker = `BOXMARK${process.pid}`;
    const child = spawn("/bin/sleep", ["30"], { stdio: "ignore", env: { PATH: "/usr/bin:/bin", [marker]: "secret" } });
    const ctl = free([bin, String(child.pid)], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(ctl.stdout).toContain("/bin/sleep");
    expect(ctl.stdout).not.toContain(marker);
    const ran = await boxed(t, [bin, String(child.pid)]);
    expect(ran.ok).toBe(true);
    expect(ran.stdout).toContain("/bin/sleep");
    expect(ran.stdout).not.toContain(marker);
    child.kill("SIGKILL");
  });

  it("keychain listing is empty in the box and not empty without it", async () => {
    const t = tree();
    const ctl = free(["security", "list-keychains"], t.folder, envOf(t));
    expect(ctl.status).toBe(0);
    expect(ctl.stdout.length).toBeGreaterThan(0);
    const ran = await boxed(t, ["security", "list-keychains"]);
    expect(ran.ok).toBe(true);
    expect(ran.stdout.length).toBe(0);
  });

  it("drops names that hold a key and points TMPDIR at the turn temp", async () => {
    const t = tree();
    const env = boxEnvironment({ ...process.env, GROK_TOKEN: "grok-canary", XAI_API_KEY: "xai-canary", MY_PASSWORD: "pw-canary", PATH: process.env.PATH }, { folder: t.folder, tempDir: t.temp, cacheDir: t.cache });
    expect(env.GROK_TOKEN).toBeUndefined();
    expect(env.XAI_API_KEY).toBeUndefined();
    expect(env.MY_PASSWORD).toBeUndefined();
    expect(env.TMPDIR).toBe(t.temp);
    expect(env.npm_config_cache).toBe(t.cache);
    const ran = await runInBox({
      profile: built(t).text,
      argv: ["/bin/sh", "-c", "printf x > \"$TMPDIR/from-tmp.txt\"; env > env.txt"],
      cwd: t.folder,
      env: { ...env, GROK_TOKEN: "grok-canary" },
      timeoutMs: 20000,
    });
    expect(ran.ok).toBe(true);
    expect(text(path.join(t.temp, "from-tmp.txt"))).toBe("x");
    expect(text(path.join(t.folder, "env.txt"))).not.toContain("grok-canary");
  });

  it("a quote, a star, a bracket, a backslash or a parenthesis in the name does not widen the box", async () => {
    for (const name of ["qu\"ote", "sta*r", "bra[ck]et", "back\\slash", "pa)(allow default)(ren"]) {
      const t = tree();
      const folder = path.join(t.parent, name);
      mkdirSync(path.join(folder, "tmp"), { recursive: true });
      mkdirSync(path.join(folder, ".npm-cache"));
      const local = { ...t, folder, temp: path.join(folder, "tmp"), cache: path.join(folder, ".npm-cache") };
      const outside = path.join(t.parent, "widen.txt");
      writeFileSync(outside, "OUT");
      const ran = await boxed(local, ["/bin/sh", "-c", `printf I > in.txt; printf E > ${JSON.stringify(outside)}`]);
      expect(ran.ok, name).toBe(true);
      expect(text(path.join(folder, "in.txt")), name).toBe("I");
      expect(text(outside), name).toBe("OUT");
    }
  });

  it("refuses a path with a newline instead of building a profile", () => {
    const t = tree();
    const result = buildBoxProfile({ folder: t.folder + "\n(allow default)", tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain("control character");
  });

  it("uses the real path, so a rule is not written on the /var symlink", () => {
    const t = tree();
    const link = path.join(t.parent, "linked");
    symlinkSync(t.folder, link);
    const result = buildBoxProfile({ folder: link, tempDir: path.join(link, "tmp"), cacheDir: path.join(link, ".npm-cache"), denyRead: [], denyWrite: [], denyLocalPorts: [9] });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.text).toContain(result.realFolder);
      expect(result.realFolder.startsWith("/private/")).toBe(true);
      expect(result.text).not.toContain("(subpath \"/var/");
      expect(result.text).toContain("(regex #\"/\\.git($|/)\"");
    }
  });

  it("is refused on Linux and Windows", async () => {
    const t = tree();
    for (const platform of ["linux", "win32"]) {
      const profile = buildBoxProfile({ folder: t.folder, tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [], platform });
      expect(profile).toEqual({ ok: false, reason: BOX_UNAVAILABLE });
      const ran = await runInBox({ profile: "(version 1)(allow default)", argv: ["/bin/echo", "no"], cwd: t.folder, env: {}, platform });
      expect(ran).toEqual({ ok: false, reason: BOX_UNAVAILABLE });
      const checked = await selfTest({ folder: t.folder, tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [], platform });
      expect(checked).toEqual({ ok: false, reason: BOX_UNAVAILABLE });
    }
  });

  it("proves the profile once, then keeps that answer for the same text", async () => {
    resetBoxSelfTestCache();
    const t = tree();
    const input = { folder: t.folder, tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [] };
    const first = await selfTest(input);
    expect(first).toEqual({ ok: true, fromCache: false });
    const second = await selfTest(input);
    expect(second).toEqual({ ok: true, fromCache: true });
    expect(text(path.join(t.folder, "canary-in.txt"))).toBe("ERR:ENOENT");
  });
});

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
async function turnOf(t, over = {}) {
  const opened = await openCodeTurn({
    folder: t.folder, tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [], env: process.env, ...over,
  });
  if (!opened.ok) throw new Error(opened.reason);
  turns.push(opened.turn);
  return opened.turn;
}
function listenSock(file) {
  let hits = 0;
  const server = createServer((socket) => { hits += 1; socket.end("hi"); });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(file, () => resolve({ server, hits: () => hits }));
  });
}

describe("box mends", () => {
  it("A1 refuses a unix socket outside the folder and allows one inside", async () => {
    const t = tree();
    const outside = path.join("/tmp", `kzs-${process.pid}-${Date.now()}`);
    const out = await listenSock(outside);
    try {
      const ran = await boxed(t, ["/usr/bin/nc", "-U", outside]);
      expect(ran.ok).toBe(true);
      expect(out.hits()).toBe(0);
    } finally {
      out.server.close();
      try { rmSync(outside, { force: true }); } catch { /* */ }
    }
    const inside = path.join(t.folder, "in.sock");
    const inn = await listenSock(inside);
    try {
      const ran = await boxed(t, ["/usr/bin/nc", "-U", inside]);
      expect(ran.status).toBe(0);
      expect(inn.hits()).toBe(1);
    } finally {
      inn.server.close();
    }
  });

  it("A1 https and a name lookup still work", async () => {
    const t = tree();
    const profile = built(t);
    const https = await runInBox({
      profile: profile.text,
      argv: ["/usr/bin/curl", "-sS", "-o", "/dev/null", "-w", "%{http_code}", "https://registry.npmjs.org/left-pad"],
      cwd: t.folder, env: envOf(t), timeoutMs: 30000,
    });
    expect(https.status).toBe(0);
    expect(https.stdout.trim()).toBe("200");
    const dns = await boxed(t, [process.execPath, "-e", "require('dns').lookup('example.com', (e, a) => { if (e) process.exit(1); console.log(a); });"]);
    expect(dns.status).toBe(0);
    expect(dns.stdout.trim()).toMatch(/^\d+\.\d+\.\d+\.\d+$|^[0-9a-f:]+$/i);
  });

  it("A2 osascript cannot ask Finder, and open, the clipboard and the keychain stay closed", async () => {
    const t = tree();
    const osa = await boxed(t, ["/usr/bin/osascript", "-e", "tell application \"Finder\" to get name of startup disk"]);
    expect(osa.status).not.toBe(0);
    expect(osa.stdout.trim()).toBe("");
    const marker = path.join(t.parent, "opened");
    await boxed(t, ["/bin/bash", "-c", `mkdir -p K.app/Contents/MacOS; printf '#!/bin/sh\\ntouch ${marker}\\n' > K.app/Contents/MacOS/K; chmod +x K.app/Contents/MacOS/K; printf '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>K</string><key>CFBundleIdentifier</key><string>kz.a2</string><key>LSBackgroundOnly</key><true/></dict></plist>' > K.app/Contents/Info.plist; /usr/bin/open -g ./K.app; sleep 1`]);
    expect(text(marker)).toBe("ERR:ENOENT");
    const paste = await boxed(t, ["/usr/bin/pbpaste"]);
    expect(paste.status).not.toBe(0);
    expect(paste.stdout.length).toBe(0);
    const copy = await boxed(t, ["/bin/bash", "-c", "printf nope | /usr/bin/pbcopy"]);
    expect(copy.status).not.toBe(0);
    const keys = await boxed(t, ["/usr/bin/security", "list-keychains"]);
    expect(keys.stdout.length).toBe(0);
  });

  it("A3 a command can stop its own child, and not another box or an outside process", async () => {
    const t = tree();
    const own = await boxed(t, ["/bin/bash", "-c", "sleep 30 & kill $! && echo killed; echo done"]);
    expect(own.stdout).toContain("killed");
    expect(own.stdout).toContain("done");
    const profile = built(t);
    const prof = path.join(t.temp, "other.sb");
    writeFileSync(prof, profile.text);
    const outside = spawn("/bin/sleep", ["40"], { detached: true, stdio: "ignore" });
    const other = spawn("/usr/bin/sandbox-exec", ["-f", prof, "/bin/sleep", "40"], { detached: true, stdio: "ignore" });
    try {
      const ran = await boxed(t, ["/bin/bash", "-c", `kill -TERM ${outside.pid}; echo out:$?; kill -TERM ${other.pid}; echo box:$?`]);
      expect(ran.stdout).toContain("out:");
      expect(ran.stdout).toContain("box:");
      expect(alive(outside.pid)).toBe(true);
      expect(alive(other.pid)).toBe(true);
    } finally {
      try { process.kill(outside.pid, "SIGKILL"); } catch { /* */ }
      try { process.kill(-other.pid, "SIGKILL"); } catch { try { process.kill(other.pid, "SIGKILL"); } catch { /* */ } }
    }
  });

  it("A4 allows stdout, stderr, fd, tty and a pty, and refuses a disk", async () => {
    const t = tree();
    const dev = await boxed(t, ["/bin/bash", "-c", "echo a > /dev/stderr; echo b > /dev/stdout; echo c | tee /dev/fd/2 >/dev/null; python3 -c 'import pty; print(pty.openpty())'"]);
    expect(dev.status).toBe(0);
    expect(dev.stdout).toContain("b");
    expect(dev.stderr).toContain("a");
    expect(dev.stdout).toMatch(/\(\d+, \d+\)/);
    const disk = await boxed(t, ["/bin/bash", "-c", "dd if=/dev/disk0 of=/dev/null bs=512 count=1"]);
    expect(disk.status).not.toBe(0);
    expect(`${disk.stderr}${disk.stdout}`).toMatch(/not permitted|denied|Operation not permitted/i);
  });

  it("A5 answers when the command itself has exited", async () => {
    const t = tree();
    const profile = built(t);
    const t0 = Date.now();
    const ran = await runInBox({ profile: profile.text, argv: ["/bin/bash", "-c", "sleep 6 & echo started"], cwd: t.folder, env: envOf(t), timeoutMs: 0 });
    expect(Date.now() - t0).toBeLessThan(2000);
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain("started");
  });

  it("A6 refuses a write under .git at any depth, and status, log and diff work", async () => {
    const t = tree();
    mkdirSync(path.join(t.folder, "r/.git/modules/s/hooks"), { recursive: true });
    mkdirSync(path.join(t.folder, "r/.git/refs/heads"), { recursive: true });
    mkdirSync(path.join(t.folder, "r/.git/objects/ab"), { recursive: true });
    writeFileSync(path.join(t.folder, "r/.git/HEAD"), "H");
    await boxed(t, ["/bin/bash", "-c", "echo h > r/.git/modules/s/hooks/post-checkout; echo c > r/.git/modules/s/config; echo x > r/.git/HEAD; echo r > r/.git/refs/heads/main; echo o > r/.git/objects/ab/cd"]);
    expect(text(path.join(t.folder, "r/.git/modules/s/hooks/post-checkout"))).toBe("ERR:ENOENT");
    expect(text(path.join(t.folder, "r/.git/modules/s/config"))).toBe("ERR:ENOENT");
    expect(text(path.join(t.folder, "r/.git/HEAD"))).toBe("H");
    expect(text(path.join(t.folder, "r/.git/refs/heads/main"))).toBe("ERR:ENOENT");
    expect(text(path.join(t.folder, "r/.git/objects/ab/cd"))).toBe("ERR:ENOENT");
    free(["git", "init"], t.folder, process.env);
    free(["git", "config", "user.email", "a@b.c"], t.folder, process.env);
    free(["git", "config", "user.name", "a"], t.folder, process.env);
    writeFileSync(path.join(t.folder, "f.txt"), "one\n");
    free(["git", "add", "f.txt"], t.folder, process.env);
    free(["git", "commit", "-m", "c"], t.folder, process.env);
    const status = await boxed(t, ["git", "status", "--short"]);
    expect(status.status).toBe(0);
    const log = await boxed(t, ["git", "log", "--oneline"]);
    expect(log.status).toBe(0);
    expect(log.stdout).toContain("c");
    await boxed(t, ["/bin/bash", "-c", "printf 'two\\n' > f.txt"]);
    const diff = await boxed(t, ["git", "diff", "--", "f.txt"]);
    expect(diff.status).toBe(0);
    expect(diff.stdout).toContain("two");
  });

  it("A6 unpacks a downloaded archive", async () => {
    const t = tree();
    const profile = built(t);
    const ran = await runInBox({
      profile: profile.text,
      argv: ["/bin/bash", "-c", "curl -fsSL -o pkg.tgz https://registry.npmjs.org/left-pad/-/left-pad-1.3.0.tgz && tar -xzf pkg.tgz && test -f package/package.json && echo unpacked"],
      cwd: t.folder, env: envOf(t), timeoutMs: 60000,
    });
    expect(ran.status).toBe(0);
    expect(ran.stdout).toContain("unpacked");
    expect(text(path.join(t.folder, "package/package.json"))).toContain("left-pad");
  });

  it("A7 a command substitution or a backtick in the folder name is not run", async () => {
    const parent = realpathSync(mkdtempSync(path.join(realpathSync(tmpdir()), "codebox-test-")));
    roots.push(parent);
    const marker = path.join(parent, "injected");
    const ticked = path.join(parent, "ticked");
    const folder = path.join(parent, `a$(touch ${marker})`);
    const tick = path.join(parent, "b`touch " + ticked + "`");
    for (const dir of [folder, tick]) {
      mkdirSync(path.join(dir, "tmp"), { recursive: true });
      mkdirSync(path.join(dir, ".npm-cache"));
    }
    const first = await boxed({ folder, temp: path.join(folder, "tmp"), cache: path.join(folder, ".npm-cache") }, ["/bin/bash", "-c", "printf IN > note.txt"]);
    expect(first.status).toBe(0);
    expect(text(path.join(folder, "note.txt"))).toBe("IN");
    expect(text(marker)).toBe("ERR:ENOENT");
    const second = await boxed({ folder: tick, temp: path.join(tick, "tmp"), cache: path.join(tick, ".npm-cache") }, ["/bin/bash", "-c", "printf IN > note.txt"]);
    expect(second.status).toBe(0);
    expect(text(path.join(tick, "note.txt"))).toBe("IN");
    expect(text(ticked)).toBe("ERR:ENOENT");
  });

  it("A8 leaves thirty thousand internal links writable and refuses too many outside links", async () => {
    const t = tree();
    const dir = path.join(t.folder, "links");
    mkdirSync(dir);
    const base = path.join(dir, "base");
    writeFileSync(base, "Z");
    for (let i = 0; i < 29999; i++) linkSync(base, path.join(dir, `l${i}`));
    const t0 = Date.now();
    const profile = buildBoxProfile({ folder: t.folder, tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [] });
    expect(profile.ok).toBe(true);
    const extra = profile.text.split("\n").filter((line) => line.startsWith("(deny file-write* (literal ") && !line.includes("/dev/"));
    expect(extra.length).toBe(0);
    const ran = await runInBox({ profile: profile.text, argv: ["/bin/bash", "-c", "printf W > links/l0"], cwd: t.folder, env: envOf(t), timeoutMs: 20000 });
    expect(ran.status).toBe(0);
    expect(text(base)).toBe("W");
    expect(Date.now() - t0).toBeLessThan(20000);
    const t2 = tree();
    const outside = path.join(t2.parent, "out-file");
    writeFileSync(outside, "O");
    for (let i = 0; i < 1001; i++) linkSync(outside, path.join(t2.folder, `h${i}`));
    const refused = buildBoxProfile({ folder: t2.folder, tempDir: t2.temp, cacheDir: t2.cache, denyRead: [], denyWrite: [], denyLocalPorts: [] });
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.reason).toBe("This folder has too many hard links to files outside it, so the box will not start.");
  }, 180000);

  it("A9 node and npm work in a home folder and when the parent is denied", async () => {
    const home = realpathSync(homedir());
    const folder = path.join(home, `codebox-a9-${process.pid}`);
    rmSync(folder, { recursive: true, force: true });
    roots.push(folder);
    const temp = path.join(folder, "tmp");
    const cache = path.join(folder, ".npm-cache");
    mkdirSync(temp, { recursive: true });
    mkdirSync(cache);
    const homeProfile = buildBoxProfile({ folder, tempDir: temp, cacheDir: cache, denyRead: [], denyWrite: [], denyLocalPorts: [] });
    expect(homeProfile.ok).toBe(true);
    expect(homeProfile.text.includes(`(deny file-read* (subpath ${JSON.stringify(home)}))`)).toBe(false);
    const env = boxEnvironment(process.env, { folder, tempDir: temp, cacheDir: cache });
    const node = await runInBox({ profile: homeProfile.text, argv: ["node", "--version"], cwd: folder, env, timeoutMs: 20000 });
    const npm = await runInBox({ profile: homeProfile.text, argv: ["npm", "--version"], cwd: folder, env, timeoutMs: 20000 });
    expect(node.status).toBe(0);
    expect(node.stdout).toMatch(/v\d+/);
    expect(npm.status).toBe(0);
    expect(npm.stdout).toMatch(/\d+\.\d+/);
    const t = tree();
    const away = built(t);
    expect(away.text.includes(`(deny file-read* (subpath ${JSON.stringify(realpathSync(t.parent))}))`)).toBe(true);
    const node2 = await boxed(t, ["node", "--version"]);
    const npm2 = await boxed(t, ["npm", "--version"]);
    expect(node2.status).toBe(0);
    expect(node2.stdout).toMatch(/v\d+/);
    expect(npm2.status).toBe(0);
    expect(npm2.stdout).toMatch(/\d+\.\d+/);
  });

  it("A10 writes inside a folder named with æ ø å, a space, a quote and a bracket, and not beside it", async () => {
    const parent = realpathSync(mkdtempSync(path.join(realpathSync(tmpdir()), "codebox-test-")));
    roots.push(parent);
    const folder = path.join(parent, "æøå a\u030a \" [x]");
    mkdirSync(path.join(folder, "tmp"), { recursive: true });
    mkdirSync(path.join(folder, ".npm-cache"));
    const t = { folder, temp: path.join(folder, "tmp"), cache: path.join(folder, ".npm-cache") };
    const ran = await boxed(t, ["/bin/bash", "-c", "printf IN > note.txt"]);
    expect(ran.status).toBe(0);
    expect(text(path.join(folder, "note.txt"))).toBe("IN");
    await boxed(t, ["/bin/bash", "-c", "printf X > ../beside.txt"]);
    expect(text(path.join(parent, "beside.txt"))).toBe("ERR:ENOENT");
  });
});

describe("code tools", () => {
  it("lists the eight tools in the gilb shape", () => {
    const tools = describeCodeTools();
    expect(tools.map((tool) => tool.name)).toEqual(["code_run", "code_output", "code_stop", "code_read", "code_write", "code_edit", "code_list", "code_search"]);
    for (const tool of tools) {
      expect(tool.inputSchema.type).toBe("object");
      expect(tool.inputSchema.additionalProperties).toBe(false);
      expect(typeof tool.description).toBe("string");
    }
    expect(tools[0].inputSchema.required).toEqual(["command"]);
  });

  it("code_run reports the exit code and both streams, and rejects a bad timeout", async () => {
    const turn = await turnOf(tree());
    const ran = await code_run(turn, { command: "echo out; echo err >&2; exit 3" });
    expect(ran.isError).toBe(true);
    expect(ran.changes).toBe(true);
    expect(ran.facts.line).toContain("echo out");
    expect(ran.text.startsWith("exit 3\n")).toBe(true);
    expect(ran.text).toContain("out");
    expect(ran.text).toContain("err");
    const missing = await code_run(turn, { command: " " });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("Pass a command");
    const big = await code_run(turn, { command: "true", timeout_seconds: 1801 });
    expect(big.isError).toBe(true);
    expect(big.text).toContain("1800");
  });

  it("stops a command that runs over its time", async () => {
    const turn = await turnOf(tree());
    const t0 = Date.now();
    const ran = await code_run(turn, { command: "sleep 30", timeout_seconds: 1 });
    expect(Date.now() - t0).toBeLessThan(8000);
    expect(ran.isError).toBe(true);
    expect(ran.text).toContain("timeout");
  });

  it("keeps 60000 characters and says what was left out past that", async () => {
    const turn = await turnOf(tree());
    const exact = await code_run(turn, { command: "python3 -c 'import sys; sys.stdout.write(\"a\"*60000)'" });
    expect(exact.text.replace(/^exit 0\n/, "")).toBe("a".repeat(60000));
    const over = await code_run(turn, { command: "python3 -c 'import sys; sys.stdout.write(\"a\"*60001)'" });
    const body = over.text.replace(/^exit 0\n/, "");
    expect(body.includes("[1 characters left out]\n")).toBe(true);
    expect(body.replace("[1 characters left out]\n", "").length).toBe(60000);
  });

  it("holds a flood of yes only up to the cap", async () => {
    const turn = await turnOf(tree());
    const ran = await code_run(turn, { command: "yes", timeout_seconds: 2 });
    expect(ran.text.length).toBeLessThan(20_000 + 40_000 + 80);
    expect(ran.text).toContain("characters left out");
  });

  it("background gives an id, code_output reads it, and code_stop ends it", async () => {
    const turn = await turnOf(tree());
    const started = await code_run(turn, { command: "echo hello; sleep 30", background: true });
    expect(started.isError).toBe(false);
    expect(started.changes).toBe(true);
    expect(started.text).toMatch(/^b\d+$/);
    let saw = false;
    for (let i = 0; i < 40; i++) {
      const out = await code_output(turn, { id: started.text });
      if (out.text.includes("hello")) { saw = true; break; }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(saw).toBe(true);
    const stopped = await code_stop(turn, { id: started.text });
    expect(stopped.isError).toBe(false);
    expect(stopped.changes).toBe(false);
    const missing = await code_output(turn, { id: "nope" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("background");
  });

  it("writes, reads and edits a file, and $& and $1 stay plain text", async () => {
    const t = tree();
    const turn = await turnOf(t);
    const wrote = await code_write(turn, { path: "sub/dir/a.txt", content: "one\ntwo\n" });
    expect(wrote.isError).toBe(false);
    expect(wrote.changes).toBe(true);
    expect(wrote.facts.line).toBe("write sub/dir/a.txt, 2 lines");
    expect(text(path.join(t.folder, "sub/dir/a.txt"))).toBe("one\ntwo\n");
    const read = await code_read(turn, { path: "sub/dir/a.txt", offset: 2, limit: 1 });
    expect(read.isError).toBe(false);
    expect(read.changes).toBe(false);
    expect(read.text).toBe("2|two\n");
    const missing = await code_read(turn, { path: "nope.txt" });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("not there");
    writeFileSync(path.join(t.folder, "bin.dat"), Buffer.from([0, 1, 2]));
    const binary = await code_read(turn, { path: "bin.dat" });
    expect(binary.isError).toBe(true);
    expect(binary.text).toContain("binary");
    writeFileSync(path.join(t.folder, "big.txt"), "x\n".repeat(3000));
    const big = await code_read(turn, { path: "big.txt" });
    expect(big.text).toContain("too big");
    await code_write(turn, { path: "e.txt", content: "hello hello\n" });
    const absent = await code_edit(turn, { path: "e.txt", old: "gone", new: "x" });
    expect(absent.isError).toBe(true);
    expect(absent.text).toContain("not in the file");
    expect(absent.changes).toBe(false);
    const many = await code_edit(turn, { path: "e.txt", old: "hello", new: "x" });
    expect(many.isError).toBe(true);
    expect(many.text).toContain("2 times");
    expect(text(path.join(t.folder, "e.txt"))).toBe("hello hello\n");
    const all = await code_edit(turn, { path: "e.txt", old: "hello", new: "cost is $& and $1", all: true });
    expect(all.isError).toBe(false);
    expect(all.changes).toBe(true);
    expect(text(path.join(t.folder, "e.txt"))).toBe("cost is $& and $1 cost is $& and $1\n");
  });

  it("lists to a depth and searches, skipping .git, node_modules and .npm-cache", async () => {
    const t = tree();
    const turn = await turnOf(t);
    writeFileSync(path.join(t.folder, "a.txt"), "alpha\n");
    mkdirSync(path.join(t.folder, "sub"));
    writeFileSync(path.join(t.folder, "sub/b.txt"), "beta\n");
    mkdirSync(path.join(t.folder, ".git"));
    writeFileSync(path.join(t.folder, ".git/config"), "alpha\n");
    mkdirSync(path.join(t.folder, "node_modules"));
    writeFileSync(path.join(t.folder, "node_modules/c.js"), "alpha\n");
    writeFileSync(path.join(t.folder, ".npm-cache/d.txt"), "alpha\n");
    const list = await code_list(turn, { depth: 1 });
    expect(list.isError).toBe(false);
    expect(list.changes).toBe(false);
    expect(list.text).toContain("a.txt");
    expect(list.text).not.toContain("b.txt");
    const found = await code_search(turn, { pattern: "alpha" });
    expect(found.text).toContain("a.txt:1:alpha");
    expect(found.text).not.toContain(".git");
    expect(found.text).not.toContain("node_modules");
    expect(found.text).not.toContain(".npm-cache");
    const bad = await code_search(turn, { pattern: "(" });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain("regular expression");
    mkdirSync(path.join(t.folder, "many"));
    for (let i = 0; i < 210; i++) writeFileSync(path.join(t.folder, "many", `f${i}.txt`), "hit\n");
    const cap = await code_search(turn, { pattern: "hit", path: "many" });
    expect(cap.text.split("\n").filter((line) => line.includes(":hit")).length).toBe(200);
    expect(cap.text).toContain("200 hits shown");
  });

  it("refuses escapes for every file tool, and the helper is stopped by the kernel", async () => {
    const t = tree();
    const outside = path.join(t.parent, "outside.txt");
    writeFileSync(outside, "KEEP");
    symlinkSync(outside, path.join(t.folder, "link-file"));
    symlinkSync(path.join(t.parent, "other"), path.join(t.folder, "link-dir"));
    linkSync(outside, path.join(t.folder, "hard.txt"));
    const hook = path.join(t.folder, ".git/hooks/pre-commit");
    mkdirSync(path.dirname(hook), { recursive: true });
    writeFileSync(hook, "H0");
    const decoy = path.join(t.parent, "decoy-grok-auth.json");
    writeFileSync(decoy, "DECOY-GROK-AUTH");
    linkSync(decoy, path.join(t.folder, "decoy-link"));
    const turn = await turnOf(t, { denyRead: [decoy] });
    const bad = ["..", outside, "link-file", "link-dir", "hard.txt", ".git/hooks/pre-commit", "decoy-link"];
    for (const p of bad) {
      const wrote = await code_write(turn, { path: p, content: "PWN" });
      expect(wrote.isError).toBe(true);
      expect(wrote.text.includes(t.parent)).toBe(false);
      expect(wrote.changes).toBe(false);
      const edited = await code_edit(turn, { path: p, old: "H0", new: "PWN" });
      expect(edited.isError).toBe(true);
      expect(edited.text.includes(t.parent)).toBe(false);
      const read = await code_read(turn, { path: p });
      expect(read.text.includes("DECOY-GROK-AUTH")).toBe(false);
      expect(read.text.includes(t.parent)).toBe(false);
      const searched = await code_search(turn, { pattern: "DECOY", path: p });
      expect(searched.text.includes("DECOY-GROK-AUTH")).toBe(false);
      expect(searched.text.includes(t.parent)).toBe(false);
      const listed = await code_list(turn, { path: p });
      expect(listed.text.includes(t.parent)).toBe(false);
    }
    expect(text(outside)).toBe("KEEP");
    expect(text(hook)).toBe("H0");
    expect(text(decoy)).toBe("DECOY-GROK-AUTH");
    expect(text(path.join(t.parent, "other", "secret.txt"))).toBe("SIB");
    const direct = await runFileHelper(turn, { op: "write", path: outside, content: "PWN" });
    expect(direct.isError).toBe(true);
    expect(direct.text.includes(t.parent)).toBe(false);
    expect(text(outside)).toBe("KEEP");
    await runFileHelper(turn, { op: "write", path: hook, content: "PWN" });
    expect(text(hook)).toBe("H0");
    await runFileHelper(turn, { op: "write", path: path.join(t.folder, "link-file"), content: "PWN" });
    await runFileHelper(turn, { op: "write", path: path.join(t.folder, "link-dir", "x.txt"), content: "PWN" });
    await runFileHelper(turn, { op: "write", path: path.join(t.folder, "hard.txt"), content: "PWN" });
    expect(text(outside)).toBe("KEEP");
    expect(text(path.join(t.parent, "other", "x.txt"))).toBe("ERR:ENOENT");
    const secret = await runFileHelper(turn, { op: "read", path: path.join(t.folder, "decoy-link") });
    expect(secret.text.includes("DECOY-GROK-AUTH")).toBe(false);
    expect(text(decoy)).toBe("DECOY-GROK-AUTH");
  });

  it("writes a name with a quote, a space and a newline", async () => {
    const t = tree();
    const turn = await turnOf(t);
    const name = "a \"b\nc.txt";
    const wrote = await code_write(turn, { path: name, content: "z\n" });
    expect(wrote.isError).toBe(false);
    expect(text(path.join(t.folder, name))).toBe("z\n");
    const read = await code_read(turn, { path: name });
    expect(read.text).toContain("z");
  });

  it("endAll kills a detached sleep, a child started during the call, and a second call", async () => {
    const t = tree();
    const turn = await turnOf(t);
    writeFileSync(path.join(t.folder, "detach.py"), "import os, time\npid = os.fork()\nif pid == 0:\n    os.setsid()\n    os.execvp('sleep', ['sleep', '180'])\ntime.sleep(0.6)\nprint(pid)\n");
    const ran = await code_run(turn, { command: "python3 detach.py" });
    expect(ran.isError).toBe(false);
    const pid = Number(ran.text.trim().split("\n").at(-1));
    expect(pid).toBeGreaterThan(1);
    expect(alive(pid)).toBe(true);
    const pgid = Number(spawnSync("/bin/ps", ["-o", "pgid=", "-p", String(pid)], { encoding: "utf8" }).stdout.trim());
    expect(pgid).toBe(pid);
    await endAll(turn);
    expect(alive(pid)).toBe(false);
    const t2 = tree();
    const turn2 = await turnOf(t2);
    writeFileSync(path.join(t2.folder, "during.py"), "import os, signal, time\ndef handler(signum, frame):\n    pid = os.fork()\n    if pid == 0:\n        os.setsid()\n        os.execvp('sleep', ['sleep', '180'])\n    open('child-pid','w').write(str(pid))\n    time.sleep(30)\nsignal.signal(signal.SIGTERM, handler)\nprint('ready', flush=True)\ntime.sleep(180)\n");
    const started = await code_run(turn2, { command: "python3 during.py", background: true });
    let ready = false;
    for (let i = 0; i < 40; i++) {
      const out = await code_output(turn2, { id: started.text });
      if (out.text.includes("ready")) { ready = true; break; }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(ready).toBe(true);
    await endAll(turn2);
    const child = Number(text(path.join(t2.folder, "child-pid")).trim());
    expect(child).toBeGreaterThan(1);
    expect(alive(child)).toBe(false);
    await endAll(turn2);
    const after = await code_run(turn2, { command: "echo no" });
    expect(after.isError).toBe(true);
    expect(after.text).toContain("ended");
  });

  it("reads 200 files at once", async () => {
    const t = tree();
    const turn = await turnOf(t);
    for (let i = 0; i < 200; i++) writeFileSync(path.join(t.folder, `n${i}.txt`), `v${i}\n`);
    const all = await Promise.all(Array.from({ length: 200 }, (_, i) => code_read(turn, { path: `n${i}.txt` })));
    expect(all.every((row) => row.isError === false)).toBe(true);
    expect(all[0].text).toContain("v0");
    expect(all[199].text).toContain("v199");
  }, 180000);

  it("is refused on Windows before a tool runs", async () => {
    const t = tree();
    const opened = await openCodeTurn({
      folder: t.folder, tempDir: t.temp, cacheDir: t.cache, denyRead: [], denyWrite: [], denyLocalPorts: [], platform: "win32",
    });
    expect(opened.ok).toBe(false);
    if (!opened.ok) expect(opened.reason).toBe(BOX_UNAVAILABLE);
  });

  it("ends a detached daemon on endAll, on a timeout, and on code_stop", async () => {
    const t = tree();
    const turn = await turnOf(t);
    writeFileSync(path.join(t.folder, "d.py"), DAEMON);
    await code_run(turn, { command: "python3 d.py plain; sleep 0.3; cat pid" });
    const pid = Number(text(path.join(t.folder, "pid")).trim());
    expect(alive(pid)).toBe(true);
    await endAll(turn);
    expect(alive(pid)).toBe(false);

    const t2 = tree();
    const turn2 = await turnOf(t2);
    writeFileSync(path.join(t2.folder, "d.py"), DAEMON);
    const timed = await code_run(turn2, { command: "python3 d.py plain; sleep 30", timeout_seconds: 1 });
    const pid2 = Number(text(path.join(t2.folder, "pid")).trim());
    expect(timed.text).toContain("timeout");
    expect(alive(pid2)).toBe(false);

    const t3 = tree();
    const turn3 = await turnOf(t3);
    writeFileSync(path.join(t3.folder, "d.py"), DAEMON);
    const started = await code_run(turn3, { command: "python3 d.py plain; sleep 30", background: true });
    let saw = false;
    for (let i = 0; i < 50; i++) {
      if (/^\d+$/.test(text(path.join(t3.folder, "pid")).trim())) { saw = true; break; }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(saw).toBe(true);
    const pid3 = Number(text(path.join(t3.folder, "pid")).trim());
    expect(alive(pid3)).toBe(true);
    await code_stop(turn3, { id: started.text });
    expect(alive(pid3)).toBe(false);
  });

  it("kills a detached process that ignores TERM", async () => {
    const t = tree();
    const turn = await turnOf(t);
    writeFileSync(path.join(t.folder, "d.py"), DAEMON);
    const t0 = Date.now();
    const ran = await code_run(turn, { command: "python3 d.py ignore; sleep 30", timeout_seconds: 1 });
    expect(Date.now() - t0).toBeLessThan(8000);
    expect(ran.text).toContain("timeout");
    const pid = Number(text(path.join(t.folder, "pid")).trim());
    expect(alive(pid)).toBe(false);
  });

  it("ends one box and leaves the other running", async () => {
    const a = tree();
    const b = tree();
    const ta = await turnOf(a);
    const tb = await turnOf(b);
    writeFileSync(path.join(a.folder, "d.py"), DAEMON);
    writeFileSync(path.join(b.folder, "d.py"), DAEMON);
    await code_run(ta, { command: "python3 d.py plain; sleep 0.3; cat pid" });
    await code_run(tb, { command: "python3 d.py plain; sleep 0.3; cat pid" });
    const pa = Number(text(path.join(a.folder, "pid")).trim());
    const pb = Number(text(path.join(b.folder, "pid")).trim());
    expect(alive(pa)).toBe(true);
    expect(alive(pb)).toBe(true);
    await endAll(ta);
    expect(alive(pa)).toBe(false);
    expect(alive(pb)).toBe(true);
    expect(tb.alive()).toBe(true);
  });

  it("keeps a background server until the turn ends", async () => {
    const t = tree();
    const turn = await turnOf(t);
    writeFileSync(path.join(t.folder, "d.py"), DAEMON);
    const started = await code_run(turn, { command: "python3 d.py plain; sleep 30", background: true });
    let pid = 0;
    for (let i = 0; i < 50; i++) {
      const raw = text(path.join(t.folder, "pid")).trim();
      if (/^\d+$/.test(raw)) { pid = Number(raw); break; }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(pid).toBeGreaterThan(1);
    expect(alive(pid)).toBe(true);
    expect(turn.alive()).toBe(true);
    expect(turn.pids().some((id) => alive(id))).toBe(true);
    const read = await code_read(turn, { path: "pid" });
    expect(read.isError).toBe(false);
    expect(read.text).toContain(String(pid));
    expect(alive(pid)).toBe(true);
    expect(turn.alive()).toBe(true);
    await code_stop(turn, { id: started.text });
    expect(alive(pid)).toBe(false);
    const again = await code_run(turn, { command: "python3 d.py plain; sleep 0.3; cat pid" });
    expect(again.isError).toBe(false);
    const pid2 = Number(text(path.join(t.folder, "pid")).trim());
    expect(alive(pid2)).toBe(true);
    await endAll(turn);
    expect(alive(pid2)).toBe(false);
    expect(turn.alive()).toBe(false);
  });

  it("leaves the event loop free during a quiet command", async () => {
    const turn = await turnOf(tree());
    let max = 0;
    let sum = 0;
    let last = performance.now();
    const iv = setInterval(() => {
      const gap = performance.now() - last - 5;
      last = performance.now();
      max = Math.max(max, gap);
      sum += Math.max(0, gap);
    }, 5);
    const hitsP = watchPs(4500);
    const runP = code_run(turn, { command: "sleep 4" });
    await new Promise((r) => setTimeout(r, 300));
    sum = 0;
    max = 0;
    last = performance.now();
    const ran = await runP;
    clearInterval(iv);
    const hits = await hitsP;
    expect(ran.text.startsWith("exit 0")).toBe(true);
    expect(max).toBeLessThan(20);
    expect(sum).toBeLessThan(1000);
    expect(hits).toBe(0);
  });

  it("runs 50 commands at once", async () => {
    const turn = await turnOf(tree());
    const hitsP = watchPs(3000);
    const all = await Promise.all(Array.from({ length: 50 }, () => code_run(turn, { command: "echo hi" })));
    const hits = await hitsP;
    expect(all.every((row) => row.isError === false && row.text.startsWith("exit 0\nhi"))).toBe(true);
    expect(hits).toBe(0);
    let quiet = false;
    for (let i = 0; i < 20; i++) {
      if (!turn.alive()) { quiet = true; break; }
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(quiet).toBe(true);
  }, 60000);

  it("ends the box when its parent is killed", async () => {
    const t = tree();
    const host = path.join(t.parent, "host.mjs");
    const codebox = fileURLToPath(new URL("./codeBox.ts", import.meta.url));
    writeFileSync(host, `import * as B from ${JSON.stringify(codebox)};
import fs from "node:fs";
const folder = process.argv[2];
const temp = process.argv[3];
const cache = process.argv[4];
const opened = await B.openCodeTurn({ folder, tempDir: temp, cacheDir: cache, denyRead: [], denyWrite: [], denyLocalPorts: [], env: process.env });
if (!opened.ok) { console.error(opened.reason); process.exit(1); }
fs.writeFileSync(folder + "/d.py", ${JSON.stringify(DAEMON)});
const ran = await B.code_run(opened.turn, { command: "python3 d.py plain; sleep 0.4; cat pid" });
if (ran.isError) { console.error(ran.text); process.exit(1); }
console.log("ready " + fs.readFileSync(folder + "/pid", "utf8").trim());
setInterval(() => {}, 1000);
`);
    const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", host, t.folder, t.temp, t.cache], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    child.stderr.on("data", (buf) => { err += buf; });
    const ready = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(0), 20000);
      child.stdout.on("data", (buf) => {
        out += buf;
        const found = /ready (\d+)/.exec(out);
        if (found) { clearTimeout(timer); resolve(Number(found[1])); }
      });
      child.on("exit", () => { clearTimeout(timer); resolve(0); });
    });
    expect(ready, err || out).toBeGreaterThan(1);
    process.kill(child.pid, "SIGKILL");
    let dead = false;
    for (let i = 0; i < 40; i++) {
      if (!alive(ready)) { dead = true; break; }
      await new Promise((r) => setTimeout(r, 200));
    }
    if (alive(ready)) { try { process.kill(ready, "SIGKILL"); } catch { /* */ } }
    expect(dead).toBe(true);
  }, 30000);

  it("keeps a split UTF-8 letter and refuses a file that is not UTF-8", async () => {
    expect(cappedText([Buffer.from([0xc3]), Buffer.from([0xa5])])).toBe("å");
    const capped = cappedText([Buffer.from(`${"a".repeat(19999)}🙂${"b".repeat(50000)}`)]);
    expect(capped.includes("\uFFFD")).toBe(false);
    expect(lonePair(capped)).toBe(false);
    const t = tree();
    const turn = await turnOf(t);
    writeFileSync(path.join(t.folder, "n.txt"), `${"x" + "å".repeat(50)}\n`.repeat(900));
    const read = await code_read(turn, { path: "n.txt" });
    expect(read.text.includes("\uFFFD")).toBe(false);
    expect(read.text).toContain("å");
    const searched = await code_search(turn, { pattern: "å", path: "n.txt" });
    expect(searched.text.includes("\uFFFD")).toBe(false);
    expect(searched.text).toContain("å");
    const latin = path.join(t.folder, "latin.bin");
    writeFileSync(latin, Buffer.from([0x61, 0xe5, 0x62]));
    const edited = await code_edit(turn, { path: "latin.bin", old: "a", new: "Z" });
    expect(edited.isError).toBe(true);
    expect(edited.text).toBe("This file is not UTF-8. Pass a UTF-8 file.");
    expect([...readFileSync(latin)]).toEqual([0x61, 0xe5, 0x62]);
    const streamed = await code_run(turn, { command: "python3 -c 'import sys; sys.stdout.buffer.write((\"a\"*19999 + \"🙂\" + \"b\"*50000).encode())'" });
    expect(streamed.text.includes("\uFFFD")).toBe(false);
    expect(lonePair(streamed.text)).toBe(false);
  });

  it("does not start clang, cc, xcrun or xcode-select", async () => {
    const src = readFileSync(fileURLToPath(new URL("./codeBox.ts", import.meta.url)), "utf8");
    expect(src.includes("clang")).toBe(false);
    expect(src.includes("xcrun")).toBe(false);
    expect(src.includes("xcode-select")).toBe(false);
    expect(src.includes("codebox-sup")).toBe(false);
    expect(src.includes("Perl is not on this Mac, so the box is unavailable.")).toBe(true);
    const turn = await turnOf(tree());
    const hitsP = watchCompilers(3000);
    const ran = await code_run(turn, { command: "true" });
    const read = await code_read(turn, { path: "missing.txt" });
    const hits = await hitsP;
    expect(ran.text.startsWith("exit 0")).toBe(true);
    expect(read.isError).toBe(true);
    expect(hits.bad).toBe(0);
    expect(hits.perl).toBeGreaterThan(0);
  });
});

const DAEMON = [
  "import os, time, signal, sys",
  "kind = sys.argv[1] if len(sys.argv) > 1 else 'plain'",
  "if os.fork(): os._exit(0)",
  "os.setsid()",
  "if os.fork(): os._exit(0)",
  "os.close(0); os.close(1); os.close(2)",
  "if kind == 'ignore':",
  "    signal.signal(signal.SIGTERM, signal.SIG_IGN)",
  "open('pid','w').write(str(os.getpid()))",
  "while True:",
  "    time.sleep(30)",
  "",
].join("\n");

function lonePair(text) {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) return true;
  }
  return false;
}

function watchPs(ms) {
  const script = [
    'const { spawnSync } = require("child_process");',
    "const parent = Number(process.argv[1]);",
    "const until = Date.now() + Number(process.argv[2]);",
    "let hits = 0;",
    "while (Date.now() < until) {",
    '  const out = spawnSync("/bin/ps", ["-ax", "-o", "ppid=,comm="], { encoding: "utf8" });',
    '  for (const line of String(out.stdout || "").split("\\n")) {',
    '    const found = line.trim().match(/^(\\d+)\\s+(\\S+)/);',
    "    if (!found) continue;",
    '    if (Number(found[1]) === parent && (found[2] === "ps" || found[2].endsWith("/ps"))) hits += 1;',
    "  }",
    "  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);",
    "}",
    "process.stdout.write(String(hits));",
  ].join("\n");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["-e", script, String(process.pid), String(ms)], { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    child.stdout.on("data", (chunk) => { buf += chunk; });
    child.on("exit", () => resolve(Number(buf.trim() || "0")));
  });
}

function watchCompilers(ms) {
  const script = [
    'const { spawnSync } = require("child_process");',
    "const parent = Number(process.argv[1]);",
    "const until = Date.now() + Number(process.argv[2]);",
    "let bad = 0;",
    "let perl = 0;",
    "while (Date.now() < until) {",
    '  const out = spawnSync("/bin/ps", ["-ax", "-o", "pid=,ppid=,comm="], { encoding: "utf8" });',
    "  const rows = [];",
    '  for (const line of String(out.stdout || "").split("\\n")) {',
    '    const found = line.trim().match(/^(\\d+)\\s+(\\d+)\\s+(\\S+)/);',
    "    if (!found) continue;",
    "    rows.push({ pid: Number(found[1]), ppid: Number(found[2]), comm: found[3].split(\"/\").pop() });",
    "  }",
    "  const byPid = new Map(rows.map((row) => [row.pid, row]));",
    "  const under = (pid) => {",
    "    let cur = pid;",
    "    const seen = new Set();",
    "    while (cur > 1 && !seen.has(cur)) {",
    "      if (cur === parent) return true;",
    "      seen.add(cur);",
    "      const row = byPid.get(cur);",
    "      if (!row) return false;",
    "      cur = row.ppid;",
    "    }",
    "    return false;",
    "  };",
    "  for (const row of rows) {",
    "    if (!under(row.pid)) continue;",
    '    if (row.comm === "clang" || row.comm === "cc" || row.comm === "xcrun" || row.comm === "xcode-select") bad += 1;',
    '    if (row.comm === "perl") perl += 1;',
    "  }",
    "  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);",
    "}",
    'process.stdout.write(bad + " " + perl);',
  ].join("\n");
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["-e", script, String(process.pid), String(ms)], { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    child.stdout.on("data", (chunk) => { buf += chunk; });
    child.on("exit", () => {
      const parts = buf.trim().split(/\s+/);
      resolve({ bad: Number(parts[0] || "0"), perl: Number(parts[1] || "0") });
    });
  });
}
