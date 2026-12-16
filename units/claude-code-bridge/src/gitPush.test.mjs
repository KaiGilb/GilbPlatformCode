// @vitest-environment node
// GitHubSync Step 3 (Step.PushGitHub), PR4a: the push core of the bridge, before it is wired into a turn.
// Two kinds of test. PURE: the URL rule, the child's environment, the backoff, the repo guard, the classifier, the queue files.
// REAL GIT: pushOnce against a local bare repo (the "remote"), reached by a file: URL that only a test can pass as `remoteBase`. No HTTP server and no GitHub:
// what GitHub itself says (401, 404, 429, GH001, GH013) is NOT proven here; those classifier rows are marked LEAD in PUSH_CLASSIFIERS and are tested only
// as "this guessed sentence lands in this class". The words marked REAL were produced by the git of this run (recorded with git 2.50.1, Apple Git-155, 2026-12-05).
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { readJsonLines } from "./testJsonLines.mjs";
// A namespace import: a helper that does not exist yet is then a failing test, not a failed import of the whole file.
import * as B from "../bridge/bridge.mjs";
import { removeTestDir } from "./testTeardown.mjs";
import { fsckOk, plainGit } from "./gitTestKit.mjs";

const win = process.platform === "win32";
// No known token shape on purpose: the save's secret scrubber would catch a known shape by itself, and these tests must show the push's own care.
const CANARY = "canary-TOKEN-7f3a9c1e5b2d4f60-zz";
const CANARY_B64 = Buffer.from(`x-access-token:${CANARY}`).toString("base64");
const REPO = { id: 42, fullName: "octo/demo" };
const NOON = Date.UTC(2026, 11, 5, 12, 0, 0);
const SYNC = "gilb/sync-2026-12-05";

const dirs = [];
afterEach(async () => {
  for (const d of dirs.splice(0)) await removeTestDir(d);
});
const tmp = (prefix) => {
  const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  dirs.push(d);
  return d;
};
/** Every file under `dir`, as full paths. */
const filesUnder = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);
const holdsCanary = (text) => text.includes(CANARY) || text.includes(CANARY_B64) || text.includes(Buffer.from(CANARY).toString("base64"));

/** A project with no commit yet, a bare "remote" at <root>/remote/octo/demo.git, and the bridge's private folder. */
function fixture() {
  const root = tmp("gitpush-");
  const folder = path.join(root, "proj");
  const priv = path.join(root, "priv");
  const remoteRoot = path.join(root, "remote");
  const bare = path.join(remoteRoot, "octo", "demo.git");
  fs.mkdirSync(folder);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  plainGit(folder, ["init", "-q", "-b", "main"]);
  const fx = { root, folder, priv, remoteRoot, bare, base: pathToFileURL(remoteRoot).href, calls: [], ends: [] };
  fx.commit = (name, text = name) => commitIn(folder, name, text);
  /** The real runner, with every call and its end written down. */
  fx.run = async (c) => {
    fx.calls.push(c);
    const r = await B.runPushGit(c);
    fx.ends.push(r);
    return r;
  };
  fx.push = (sha, extra = {}) => B.pushOnce({ folder, sha, repo: REPO, token: CANARY, privateDir: priv, now: () => NOON, remoteBase: fx.base, run: fx.run, env: process.env, ...extra });
  fx.remoteRef = (ref) => {
    try {
      return plainGit(bare, ["rev-parse", "--verify", "-q", `refs/heads/${ref}`]).trim();
    } catch {
      return null;
    }
  };
  fx.remoteRefs = () => plainGit(bare, ["for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean);
  return fx;
}
function commitIn(folder, name, text = name) {
  fs.writeFileSync(path.join(folder, name), text + "\n");
  plainGit(folder, ["add", "-A"]);
  plainGit(folder, ["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "-m", `add ${name}`]);
  return plainGit(folder, ["rev-parse", "HEAD"]).trim();
}
/** Another clone moves the remote's `branch` (someone pushed from elsewhere). Returns the commit it put there. */
function moveRemote(fx, branch, name) {
  const other = path.join(fx.root, `other-${name}`);
  plainGit(fx.root, ["clone", "-q", fx.bare, other]);
  plainGit(other, ["checkout", "-q", "-B", "work", `origin/${branch}`]);
  const sha = commitIn(other, name);
  plainGit(other, ["push", "-q", "origin", `HEAD:refs/heads/${branch}`]);
  return sha;
}
/** The arguments after git's own `-c key=value` pairs. */
const afterConfig = (args) => {
  let i = 0;
  while (args[i] === "-c") i += 2;
  return args.slice(i);
};
/** No call may rewrite or remove history: the options of a push that could are absent, and every refspec is <40 hex>:refs/heads/<name>. */
function expectOnlyAdds(calls) {
  expect(calls.length).toBeGreaterThan(0);
  const banned = ["--force", "-f", "--delete", "-d", "--mirror", "--prune", "--all", "--tags"];
  for (const c of calls) {
    const rest = afterConfig(c.args);
    expect(rest.slice(0, 3)).toEqual(["push", "--porcelain", "--no-verify"]);
    expect(rest).toHaveLength(5);
    expect(rest[4]).toMatch(/^[0-9a-f]{40}:refs\/heads\/(main|gilb\/sync-\d{4}-\d{2}-\d{2}(-[2-9])?)$/);
    for (const a of c.args) {
      expect(banned).not.toContain(a);
      expect(a.startsWith("--force-with-lease") || a.startsWith("+") || a.startsWith(":")).toBe(false);
    }
    // `fetch` never appears as a subcommand either.
    expect(rest).not.toContain("fetch");
  }
}

describe("pushRemoteUrl: the only place a push address is made", () => {
  // Spec: Step.PushGitHub S.PushUrl — the URL comes from owner/name alone, GitHub's own limits, and the production base is fixed.
  it("builds https://github.com/<owner>/<name>.git for a good name", () => {
    expect(B.PUSH_REMOTE_BASE).toBe("https://github.com");
    expect(B.pushRemoteUrl("octo/demo")).toBe("https://github.com/octo/demo.git");
    expect(B.pushRemoteUrl("Kai-Gilb/My.Repo_1-x")).toBe("https://github.com/Kai-Gilb/My.Repo_1-x.git");
    expect(B.pushRemoteUrl(`${"a".repeat(39)}/${"b".repeat(100)}`)).toBe(`https://github.com/${"a".repeat(39)}/${"b".repeat(100)}.git`);
    expect(B.pushRemoteUrl("octo/demo", "file:///tmp/x/")).toBe("file:///tmp/x/octo/demo.git");
  });

  // Spec: Step.PushGitHub S.PushUrl — a bad owner, `..`, slash tricks, overlong and unicode names, and a `.git` ending are refused.
  it.each([
    ["an owner with a dot", "oc.to/demo"],
    ["an owner with an underscore", "oc_to/demo"],
    ["an empty owner", "/demo"],
    ["an empty name", "octo/"],
    ["no slash", "octodemo"],
    ["the name ..", "octo/.."],
    ["the name .", "octo/."],
    ["a climb in the owner", "../demo"],
    ["two slashes", "octo/demo/extra"],
    ["a double slash", "octo//demo"],
    ["a backslash", "octo\\demo"],
    ["a leading slash", "/octo/demo"],
    ["an encoded slash", "octo/de%2Fmo"],
    ["an owner of 40", `${"a".repeat(40)}/demo`],
    ["a name of 101", `octo/${"b".repeat(101)}`],
    ["unicode in the name", "octo/d\u00e9m0"],
    ["a look-alike letter in the owner", "\u043ecto/demo"],
    ["a .git ending", "octo/demo.git"],
    ["a .GIT ending", "octo/demo.GIT"],
    ["a .git.git ending", "octo/demo.git.git"],
    ["a space", "octo/de mo"],
    ["a trailing newline", "octo/demo\n"],
    ["a host in front", "other.example.test/octo/demo"],
    ["an @", "octo@other/demo"],
    ["a colon", "octo:pw/demo"],
    ["a query", "octo/demo?x=1"],
    ["a fragment", "octo/demo#x"],
  ])("refuses %s", (_what, name) => {
    expect(() => B.pushRemoteUrl(name)).toThrow();
  });

  // Spec: Step.PushGitHub S.PushUrl — the base is GitHub or a test's local folder, never another host.
  it("refuses a name that is not a string, and a base that is another host", () => {
    for (const bad of [undefined, null, 7, {}, ["octo/demo"]]) expect(() => B.pushRemoteUrl(bad)).toThrow();
    for (const base of ["https://other.example.test", "http://github.com", "https://github.com.other.example.test", "ssh://git@github.com", "file://host/share", "git://github.com", ""]) expect(() => B.pushRemoteUrl("octo/demo", base), base).toThrow();
  });
});

describe("pushChildEnv: a new environment from an allowlist", () => {
  const url = "https://github.com/octo/demo.git";
  const parent = { PATH: "/usr/bin:/bin", HOME: "/home/p", USERPROFILE: "/home/p", LANG: "nb_NO.UTF-8", GIT_TRACE: "1", GIT_TRACE_CURL: "/tmp/t", GIT_CURL_VERBOSE: "1", GIT_SSH_COMMAND: "ssh -i other", GIT_SSH: "/other", GIT_ASKPASS: "/other/askpass", SSH_ASKPASS: "/other/askpass", GIT_CONFIG_PARAMETERS: "'http.proxy=http://other'", GIT_SSL_NO_VERIFY: "1", SECRET_X: "s3cret", https_proxy: "http://other", HTTPS_PROXY: "http://other", ALL_PROXY: "http://other", XDG_CONFIG_HOME: "/other", LANGUAGE: "nb", NODE_OPTIONS: "--require /other.js", SystemRoot: "C:\\Windows" };
  // PR4b-1: the child's home is the bridge's own empty folder, given by the caller (pushOnce makes it); the parent's HOME is never passed on.
  const EMPTY_HOME = "/priv/push/k/home";
  const make = (extra = {}) => B.pushChildEnv({ token: CANARY, remoteUrl: url, parentEnv: parent, home: EMPTY_HOME, gitDir: "/priv/pushgit-1", workTree: "/w/proj", objectDir: "/w/proj/.git/objects", platform: "linux", ...extra });

  // Spec: Step.PushGitHub S.PushEnv, P.Sec.CredentialIsolation — nothing of the parent but PATH and LANG reaches the push child; its home is the bridge's empty folder, not the person's.
  it("keeps only the allowlist of the parent: tracing, ssh, askpass, proxy and secret variables are absent, and the home is the bridge's own", () => {
    const env = make();
    for (const gone of ["GIT_TRACE", "GIT_TRACE_CURL", "GIT_CURL_VERBOSE", "GIT_SSH_COMMAND", "GIT_SSH", "SSH_ASKPASS", "GIT_CONFIG_PARAMETERS", "GIT_SSL_NO_VERIFY", "SECRET_X", "https_proxy", "HTTPS_PROXY", "ALL_PROXY", "LANGUAGE", "NODE_OPTIONS", "SystemRoot"]) expect(env, gone).not.toHaveProperty(gone);
    expect(env.PATH).toBe("/usr/bin:/bin");
    // Set, never left out: with HOME unset curl finds the real home (and its .netrc) by itself.
    expect(env.HOME).toBe(EMPTY_HOME);
    expect(env.USERPROFILE).toBe(EMPTY_HOME);
    expect(env.XDG_CONFIG_HOME).toBe(EMPTY_HOME);
    expect(env.LANG).toBe("nb_NO.UTF-8");
    // No value of the child names the person's home or a place the parent pointed git at.
    for (const v of Object.values(env)) for (const bad of ["/home/p", "/other"]) expect(String(v).includes(bad), bad).toBe(false);
    // The whole list of names, so a new one cannot slip in unseen.
    expect(Object.keys(env).filter((k) => !/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k)).sort()).toEqual(
      ["GIT_ASKPASS", "GIT_ATTR_NOSYSTEM", "GIT_CONFIG_COUNT", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_DIR", "GIT_NO_LAZY_FETCH", "GIT_NO_REPLACE_OBJECTS", "GIT_OBJECT_DIRECTORY", "GIT_OPTIONAL_LOCKS", "GIT_TERMINAL_PROMPT", "GIT_WORK_TREE", "HOME", "LANG", "LC_ALL", "PATH", "USERPROFILE", "XDG_CONFIG_HOME"].sort(),
    );
  });

  // Spec: Step.PushGitHub S.PushEnv, P.Sec.CredentialIsolation — the four proxy names arrive only from what the bridge read at its start; HTTP_PROXY, ALL_PROXY and anything else do not.
  it("passes HTTPS_PROXY, https_proxy, NO_PROXY and no_proxy from the start-time reading, and no other proxy name from anywhere", () => {
    const atStart = { HTTPS_PROXY: "http://proxy.example.test:3128", https_proxy: "http://proxy.example.test:3129", NO_PROXY: "localhost", no_proxy: "127.0.0.1", HTTP_PROXY: "http://plain.example.test", http_proxy: "http://plain.example.test", ALL_PROXY: "socks5://all.example.test", all_proxy: "socks5://all.example.test", GIT_SSL_NO_VERIFY: "1", SSL_CERT_FILE: "/other/ca.pem", SECRET_X: "s3cret" };
    // pushProxyEnv is the reading: exactly the four names, in a frozen object.
    const read = B.pushProxyEnv(atStart);
    expect(read).toEqual({ HTTPS_PROXY: "http://proxy.example.test:3128", https_proxy: "http://proxy.example.test:3129", NO_PROXY: "localhost", no_proxy: "127.0.0.1" });
    expect(Object.isFrozen(read)).toBe(true);
    const env = make({ proxy: read });
    expect(env.HTTPS_PROXY).toBe("http://proxy.example.test:3128");
    expect(env.https_proxy).toBe("http://proxy.example.test:3129");
    expect(env.NO_PROXY).toBe("localhost");
    expect(env.no_proxy).toBe("127.0.0.1");
    // An object with more in it than pushProxyEnv gives (a caller's mistake) still passes the four names at most.
    const wide = make({ proxy: atStart });
    for (const e of [env, wide]) for (const gone of ["HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy", "GIT_SSL_NO_VERIFY", "SSL_CERT_FILE", "SECRET_X"]) expect(e, gone).not.toHaveProperty(gone);
    // The parent's own proxy values (`parent` holds http://other for both spellings) are never the source.
    expect(Object.values(env).some((v) => String(v).includes("http://other"))).toBe(false);
    // An empty value and one with a line break are not proxy addresses.
    expect(B.pushProxyEnv({ HTTPS_PROXY: "", NO_PROXY: "a\nb", https_proxy: "http://p.example.test" })).toEqual({ https_proxy: "http://p.example.test" });
    expect(B.pushProxyEnv({})).toEqual({});
  });

  // Spec: Step.PushGitHub S.PushEnv, P.Sec.CredentialIsolation — there is no push child without the empty home: a missing or relative one is refused, never replaced by the parent's.
  it("refuses to make an environment without an absolute home folder", () => {
    for (const home of [undefined, null, "", "relative/home", 7, "/priv/ho\0me"]) expect(() => make({ home }), String(home)).toThrow();
  });

  // Spec: Step.PushGitHub S.PushEnv — prompts are off, no system or global config is read, and git is started in the given git dir.
  it("sets the fixed switches", () => {
    const env = make();
    expect(env.GIT_TERMINAL_PROMPT).toBe("0");
    expect(env.GIT_ASKPASS).toBe("");
    expect(env.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(env.GIT_CONFIG_GLOBAL).toBe("/dev/null");
    expect(env.GIT_DIR).toBe("/priv/pushgit-1");
    expect(env.GIT_WORK_TREE).toBe("/w/proj");
    expect(env.GIT_OBJECT_DIRECTORY).toBe("/w/proj/.git/objects");
    expect(env.LC_ALL).toBe("C");
  });

  // Spec: Step.PushGitHub S.PushEnv, P.Sec.CredentialIsolation — on POSIX the exact config the child gets holds the token nowhere: the bridge's own helper, bound to the one origin, takes its place.
  it("carries exactly these config keys on POSIX, with the token in no value, and the fd 3 helper for the one origin", () => {
    const env = make();
    const n = Number(env.GIT_CONFIG_COUNT);
    const pairs = Array.from({ length: n }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]);
    expect(Object.keys(env).filter((k) => /^GIT_CONFIG_(KEY|VALUE)_/.test(k))).toHaveLength(2 * n);
    expect(pairs.map((p) => p[0])).toEqual(["credential.helper", "credential.https://github.com.helper", "core.askPass", "core.hooksPath", "http.followRedirects", "protocol.allow", "protocol.https.allow", "push.recurseSubmodules"]);
    expect(Object.fromEntries(pairs)).toEqual({ "credential.helper": "", "credential.https://github.com.helper": B.PUSH_FD_HELPER, "core.askPass": "", "core.hooksPath": "/dev/null", "http.followRedirects": "false", "protocol.allow": "never", "protocol.https.allow": "always", "push.recurseSubmodules": "no" });
    // (1) no environment value holds the token, in any of its forms; (2) no value names an extra header.
    expect(Object.entries(env).filter(([, v]) => holdsCanary(String(v))).map(([k]) => k)).toEqual([]);
    expect(Object.values(env).some((v) => /extraHeader|Authorization/i.test(String(v)))).toBe(false);
    // The helper text has the two characters backslash and n inside printf's quotes, and no token.
    expect(B.PUSH_FD_HELPER).toContain('printf "%s\\n"');
    expect(B.PUSH_FD_HELPER.startsWith("!")).toBe(true);
    // A file: remote asks for nothing, so there is no helper line for it.
    const f = make({ remoteUrl: "file:///r/octo/demo.git" });
    expect(Array.from({ length: Number(f.GIT_CONFIG_COUNT) }, (_, i) => f[`GIT_CONFIG_KEY_${i}`])).toEqual(["credential.helper", "core.askPass", "core.hooksPath", "http.followRedirects", "protocol.allow", "protocol.file.allow", "push.recurseSubmodules"]);
  });

  // Spec: P.Sec.CredentialIsolation — pushCredential: what the helper may read from fd 3, and when there is none.
  it("pushCredential gives the login for https and loopback http on POSIX, and nothing for file: or win32", () => {
    expect(B.pushCredential({ token: CANARY, remoteUrl: url, platform: "linux" })).toBe(`username=x-access-token\npassword=${CANARY}\n`);
    expect(B.pushCredential({ token: CANARY, remoteUrl: "http://127.0.0.1:5000/octo/demo.git", platform: "darwin" })).toBe(`username=x-access-token\npassword=${CANARY}\n`);
    expect(B.pushCredential({ token: CANARY, remoteUrl: "file:///r/octo/demo.git", platform: "linux" })).toBeUndefined();
    expect(B.pushCredential({ token: CANARY, remoteUrl: url, platform: "win32" })).toBeUndefined();
  });

  // Spec: Step.WinInProcessPush — on win32 git is never given the token: no environment value holds it in any form, no config key names a header or a helper, and nothing is left of the old extraHeader shape.
  // (This replaces "on win32 the token is in GIT_CONFIG_VALUE_0 only, as the Basic header of the one URL": the win32 push of an https remote is done in-process, src/winPush/.)
  it("on win32 the token is in no environment value and no config key names a header or a helper", () => {
    // Wrong reading: only the header entry is dropped, but the env still carries the token in another value, or a helper is still bound to the origin.
    const env = B.pushChildEnv({ token: CANARY, remoteUrl: url, parentEnv: { Path: "C:\\x" }, home: "C:\\s\\push\\k\\home", gitDir: "C:\\s\\pushgit-1", workTree: "C:\\w", platform: "win32", nul: "C:\\s\\empty", hooksPath: "C:\\s\\no-hooks" });
    const n = Number(env.GIT_CONFIG_COUNT);
    const pairs = Array.from({ length: n }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]);
    expect(pairs.map((p) => p[0])).toEqual(["credential.helper", "core.askPass", "core.hooksPath", "http.followRedirects", "protocol.allow", "protocol.https.allow", "push.recurseSubmodules"]);
    expect(Object.entries(env).filter(([, v]) => holdsCanary(String(v))).map(([k]) => k)).toEqual([]);
    expect(Object.values(env).some((v) => /extraHeader|Authorization/i.test(String(v)))).toBe(false);
    expect(Object.fromEntries(pairs)["credential.helper"]).toBe("");
  });

  // Spec: Step.PushGitHub S.PushEnv — the file protocol is allowed only when the (test-only) base is a file: URL; https stays off then.
  it("allows the scheme of the URL and no other", () => {
    const keys = (remoteUrl) => {
      const env = make({ remoteUrl });
      return Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => env[`GIT_CONFIG_KEY_${i}`]).filter((k) => /^protocol\./.test(k));
    };
    expect(keys(url)).toEqual(["protocol.allow", "protocol.https.allow"]);
    expect(keys("file:///tmp/r/octo/demo.git")).toEqual(["protocol.allow", "protocol.file.allow"]);
    for (const bad of ["ssh://git@github.com/octo/demo.git", "git://github.com/octo/demo.git", "http://github.com/octo/demo.git", "ext::sh -c x", "octo/demo"]) expect(() => make({ remoteUrl: bad }), bad).toThrow();
  });

  // Spec: Step.PushGitHub S.PushEnv — on Windows the names git needs are kept whatever their letter case, and the null device is the bridge's own empty file.
  it("on win32 keeps Path and SystemRoot in any case, and needs the bridge's empty file and hooks folder", () => {
    const p = { Path: "C:\\Git\\cmd", SystemRoot: "C:\\Windows", windir: "C:\\Windows", UserProfile: "C:\\Users\\p", HomeDrive: "C:", HomePath: "\\Users\\p", Temp: "C:\\T", GIT_TRACE: "1", SECRET_X: "s", ComSpec: "C:\\Windows\\cmd.exe" };
    const env = B.pushChildEnv({ token: CANARY, remoteUrl: url, parentEnv: p, home: "C:\\s\\push\\k\\home", gitDir: "C:\\s\\pushgit-1", workTree: "C:\\w", platform: "win32", nul: "C:\\s\\empty", hooksPath: "C:\\s\\no-hooks" });
    expect(env.Path).toBe("C:\\Git\\cmd");
    expect(env.SystemRoot).toBe("C:\\Windows");
    // PR4b-1: the person's profile is not passed on in any letter case, and the names that spell the real home (HomeDrive, HomePath) are gone too.
    for (const gone of ["UserProfile", "HomeDrive", "HomePath"]) expect(env, gone).not.toHaveProperty(gone);
    expect(env.USERPROFILE).toBe("C:\\s\\push\\k\\home");
    expect(env.HOME).toBe("C:\\s\\push\\k\\home");
    expect(Object.values(env).some((v) => String(v).includes("C:\\Users\\p"))).toBe(false);
    expect(env.Temp).toBe("C:\\T");
    expect(env.GIT_CONFIG_GLOBAL).toBe("C:\\s\\empty");
    for (const gone of ["GIT_TRACE", "SECRET_X", "ComSpec"]) expect(env).not.toHaveProperty(gone);
    expect(() => B.pushChildEnv({ token: CANARY, remoteUrl: url, parentEnv: p, home: "C:\\s\\push\\k\\home", gitDir: "g", workTree: "w", platform: "win32" })).toThrow();
  });

  // Spec: Step.PushGitHub S.PushEnv — no environment is made without a token, or with one that could break out of the header line.
  it("refuses an empty token and one with a line break", () => {
    for (const token of ["", undefined, null, 5, "a\nb", "a\rb", "a\0b"]) expect(() => make({ token })).toThrow();
  });
});

describe("pushBackoffMs and repoGuard", () => {
  // Spec: Step.PushGitHub S.PushBackoff — 2, 4, 8 … s, at most 300 s.
  it("doubles from 2 s and stops at 300 s (rand 0.5 is the middle: no jitter)", () => {
    const mid = () => 0.5;
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 50, 5000].map((n) => B.pushBackoffMs(n, mid))).toEqual([2000, 4000, 8000, 16000, 32000, 64000, 128000, 256000, 300000, 300000, 300000, 300000]);
    // A count that is no count waits like a first try, never 0 and never for ever.
    for (const odd of [0, -3, NaN, Infinity]) expect(B.pushBackoffMs(odd, mid)).toBe(2000);
  });

  // Spec: Step.PushGitHub S.PushBackoff — the jitter is 20 % either way, from the injected rand.
  it("moves the wait by at most 20 % either way", () => {
    expect(B.pushBackoffMs(3, () => 0)).toBe(6400);
    expect(B.pushBackoffMs(3, () => 1)).toBe(9600);
    expect(B.pushBackoffMs(20, () => 0)).toBe(240000);
    expect(B.pushBackoffMs(20, () => 1)).toBe(360000);
    // A rand outside 0..1 cannot push it further.
    expect(B.pushBackoffMs(3, () => 9)).toBe(9600);
    expect(B.pushBackoffMs(3, () => -9)).toBe(6400);
    for (let i = 0; i < 200; i++) {
      const ms = B.pushBackoffMs(4);
      expect(ms).toBeGreaterThanOrEqual(12800);
      expect(ms).toBeLessThanOrEqual(19200);
    }
  });

  // Spec: Step.PushGitHub S.PushBackoff — a Retry-After from the server wins, capped at one hour.
  it("takes Retry-After as it is, at most 3600 s", () => {
    expect(B.pushBackoffMs(1, () => 0, 60)).toBe(60000);
    expect(B.pushBackoffMs(9, () => 1, 0)).toBe(0);
    expect(B.pushBackoffMs(1, () => 0.5, 86400)).toBe(3600000);
    // Not a number of seconds: the usual backoff.
    expect(B.pushBackoffMs(2, () => 0.5, NaN)).toBe(4000);
    expect(B.pushBackoffMs(2, () => 0.5, -5)).toBe(4000);
  });

  // Spec: Step.PushGitHub S.RepoGuard — a token for another repository than the queued commit's is refused as a broken link.
  it("repoGuard: the same id passes, any other is link-broken", () => {
    expect(B.repoGuard({ repoId: 42 }, { id: 42 })).toEqual({ ok: true });
    for (const id of [43, 0, -42, "42", 42.5, NaN, null, undefined]) expect(B.repoGuard({ repoId: 42 }, { id }), String(id)).toEqual({ ok: false, code: "link-broken" });
    expect(B.repoGuard({ repoId: 42 }, undefined)).toEqual({ ok: false, code: "link-broken" });
    expect(B.repoGuard(undefined, { id: 42 })).toEqual({ ok: false, code: "link-broken" });
  });
});

describe("classifyPush: the outcome classes, from recorded words", () => {
  const sha = "5c46b3ede5b5201a7664163bbae544e1c403aa86";
  // REAL: what git 2.50.1 (Apple Git-155) printed in the real-git tests of this file on 2026-12-05 (those tests assert the same patterns on the live output).
  // Spec: Step.PushGitHub S.PushOutcome — exit 0 with no refused ref is pushed (new branch, fast-forward, up to date).
  it("REAL words: the three successes", () => {
    for (const line of [`*\t${sha}:refs/heads/main\t[new branch]`, ` \t${sha}:refs/heads/main\t05503a5..36564e6`, `=\t${sha}:refs/heads/main\t[up to date]`]) expect(B.classifyPush({ code: 0, stdout: `To file:///r/octo/demo.git\n${line}\nDone\n`, stderr: "" })).toEqual({ kind: "pushed" });
    // Exit 0 but a refused ref in the list is not a success.
    expect(B.classifyPush({ code: 0, stdout: `!\t${sha}:refs/heads/main\t[rejected] (fetch first)\n`, stderr: "" })).toEqual({ kind: "non-ff" });
  });

  // Spec: Step.PushGitHub S.PushOutcome — main holds other history: non-fast-forward, the cue for the sync branch.
  it("REAL words: fetch first and non-fast-forward", () => {
    for (const why of ["fetch first", "non-fast-forward"]) expect(B.classifyPush({ code: 1, stdout: `To file:///r/octo/demo.git\n!\t${sha}:refs/heads/main\t[rejected] (${why})\nDone\n`, stderr: "error: failed to push some refs to 'file:///r/octo/demo.git'\nhint: Updates were rejected because the remote contains work that you do not\n" })).toEqual({ kind: "non-ff" });
  });

  // Spec: Step.PushGitHub S.PushOutcome — a repository that is not there is a broken link; a refusal by the remote's own check is rejected.
  it("REAL words: a missing repository, and a pre-receive refusal", () => {
    expect(B.classifyPush({ code: 128, stdout: "", stderr: "fatal: '/r/octo/none.git' does not appear to be a git repository\nfatal: Could not read from remote repository.\n" })).toEqual({ kind: "error", code: "link-broken", retry: false });
    expect(B.classifyPush({ code: 1, stdout: `To file:///r/octo/demo.git\n!\t${sha}:refs/heads/main\t[remote rejected] (pre-receive hook declined)\nDone\n`, stderr: "error: failed to push some refs to 'file:///r/octo/demo.git'\n" })).toEqual({ kind: "error", code: "rejected", retry: false });
  });

  // LEAD: sentences from memory of git's https transport and of GitHub. NOT proven by any run; this only pins which class each guessed sentence lands in.
  // To be replaced by the words of the recorded real push run (brief section 7).
  // Spec: Step.PushGitHub S.PushOutcome — auth, link-broken, network, rate-limited, too-large and rejected, each from its guessed words.
  it.each([
    ["auth", false, "remote: Invalid username or token. Password authentication is not supported for Git operations.\nfatal: Authentication failed for 'https://github.com/octo/demo.git/'"],
    ["auth", false, "fatal: could not read Username for 'https://github.com': terminal prompts disabled"],
    ["auth", false, "fatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 401"],
    ["auth", false, "remote: Permission to octo/demo.git denied to gilb-sync[bot].\nfatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 403"],
    ["link-broken", false, "remote: Repository not found.\nfatal: repository 'https://github.com/octo/demo.git/' not found"],
    ["link-broken", false, "fatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 404"],
    ["network", true, "fatal: unable to access 'https://github.com/octo/demo.git/': Could not resolve host: github.com"],
    ["network", true, "fatal: unable to access 'https://github.com/octo/demo.git/': Failed to connect to github.com port 443 after 75003 ms: Couldn't connect to server"],
    ["network", true, "fatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 503"],
    ["network", true, "error: RPC failed; HTTP 502 curl 22 The requested URL returned error: 502\nsend-pack: unexpected disconnect while reading sideband packet\nfatal: the remote end hung up unexpectedly"],
    ["rate-limited", true, "fatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 429"],
    ["rate-limited", true, "remote: You have exceeded a secondary rate limit.\nfatal: unable to access 'https://github.com/octo/demo.git/': The requested URL returned error: 403"],
    ["too-large", false, "remote: error: File big.bin is 150.00 MB; this exceeds GitHub's file size limit of 100.00 MB\nremote: error: GH001: Large files detected. You may want to try Git Large File Storage - https://git-lfs.github.com."],
    ["rejected", false, "remote: error: GH013: Repository rule violations found for refs/heads/main.\nremote: - GITHUB PUSH PROTECTION\nremote:   Push cannot contain secrets"],
  ])("LEAD words (not proven): %s, retry %s", (code, retry, stderr) => {
    // GH001 and GH013 come with a refused ref in the list, as a real pre-receive refusal does (REAL above); the specific row must win over the general one.
    const stdout = /GH0/.test(stderr) ? `!\t${sha}:refs/heads/main\t[remote rejected] (pre-receive hook declined)\nDone\n` : "";
    expect(B.classifyPush({ code: stdout ? 1 : 128, stdout, stderr })).toEqual({ kind: "error", code, retry });
  });

  // Spec: Step.PushGitHub S.PushOutcome — a push stopped for its time limit is tried again; a git that did not start, and unknown words, are unknown.
  it("a time limit is network, anything unread is unknown", () => {
    expect(B.classifyPush({ code: null, stdout: "", stderr: "", timedOut: true })).toEqual({ kind: "error", code: "network", retry: true });
    expect(B.classifyPush({ code: null, stdout: "", stderr: "", error: "ENOENT" })).toEqual({ kind: "error", code: "unknown", retry: false });
    expect(B.classifyPush({ code: 128, stdout: "", stderr: "fatal: something nobody has seen" })).toEqual({ kind: "error", code: "unknown", retry: false });
    expect(B.classifyPush({ code: null, stdout: "", stderr: "" })).toEqual({ kind: "error", code: "unknown", retry: false });
  });

  // Spec: Step.PushGitHub S.PushOutcome — the table says for each row whether its words were seen (REAL) or guessed (LEAD), and each sample is read as its own class.
  it("every row of the table is marked REAL or LEAD and its own sample matches it", () => {
    expect(B.PUSH_CLASSIFIERS.length).toBeGreaterThanOrEqual(9);
    for (const row of B.PUSH_CLASSIFIERS) {
      expect(["REAL", "LEAD"]).toContain(row.proof);
      expect(row.match.test(row.sample), row.sample).toBe(true);
    }
    expect([...new Set(B.PUSH_CLASSIFIERS.filter((r) => r.proof === "REAL").map((r) => r.cls))].sort()).toEqual(["link-broken", "non-ff", "rejected"]);
  });
});

describe("the push queue and the push log", () => {
  const A = "a".repeat(40);
  const C = "c".repeat(40);
  const qdirOf = () => path.join(tmp("pushq-"), "push", "0123456789abcdef0123456789abcdef");
  const file = (d) => path.join(d, B.PUSH_QUEUE_FILE);

  // Spec: Step.PushGitHub S.PushQueue — one live entry per project; the per-project folder is named by the save's own project key, not by a folder name of the person.
  it("pushStateDir is <private>/push/<32 hex of the project's .git path>", () => {
    const d = B.pushStateDir(path.join("s", "git"), path.join("w", "My Project", ".git"));
    expect(path.dirname(d)).toBe(path.join("s", "git", "push"));
    expect(path.basename(d)).toMatch(/^[0-9a-f]{32}$/);
    expect(B.pushStateDir(path.join("s", "git"), path.join("w", "Other", ".git"))).not.toBe(d);
  });

  // Spec: Step.PushGitHub S.PushQueue — enqueue, a failed try, and the clear after a push.
  it("enqueue, markAttempt and clear keep one entry and count its tries", () => {
    const d = qdirOf();
    expect(B.readPushQueue(d)).toEqual({ entry: null });
    const e = B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: A }, 1000);
    expect(e).toEqual({ repoId: 42, fullName: "octo/demo", sha: A, enqueuedAt: 1000, attempts: 0, nextAttemptAt: 1000, lastCode: null });
    expect(B.readPushQueue(d)).toEqual({ entry: e });
    expect(B.markAttempt(d, { sha: A, code: "network", nextAttemptAt: 3000 })).toMatchObject({ attempts: 1, lastCode: "network", nextAttemptAt: 3000, enqueuedAt: 1000 });
    expect(B.markAttempt(d, { sha: A, code: "rate-limited", nextAttemptAt: 9000 })).toMatchObject({ attempts: 2, lastCode: "rate-limited", nextAttemptAt: 9000 });
    // The same commit again: its count and its wait stay.
    expect(B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: A }, 5000)).toMatchObject({ attempts: 2, enqueuedAt: 1000 });
    // A newer commit takes its place, counted from 0 and due at once.
    expect(B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: C }, 6000)).toEqual({ repoId: 42, fullName: "octo/demo", sha: C, enqueuedAt: 6000, attempts: 0, nextAttemptAt: 6000, lastCode: null });
    // The push of the OLD commit ends now: it neither marks nor clears the newer entry.
    expect(B.markAttempt(d, { sha: A, code: "network", nextAttemptAt: 7000 })).toBe(null);
    expect(B.clearPushQueue(d, A)).toBe(false);
    expect(B.readPushQueue(d).entry.sha).toBe(C);
    expect(B.clearPushQueue(d, C)).toBe(true);
    expect(B.readPushQueue(d)).toEqual({ entry: null });
    expect(B.clearPushQueue(d)).toBe(false);
    expect(fs.readdirSync(d)).toEqual([]);
  });

  // Spec: Step.PushGitHub S.PushQueue — the file and its folder are the person's alone (0600, 0700). File modes are POSIX-only.
  it.skipIf(win)("the queue and the log are written 0600 in a 0700 folder", () => {
    const d = qdirOf();
    B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: A }, 1000);
    B.appendPushLog(d, { at: 1000, sha: A, outcome: "pushed", branch: "main", ms: 5, attempts: 1 });
    expect(fs.statSync(file(d)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.join(d, B.PUSH_LOG_FILE)).mode & 0o777).toBe(0o600);
    expect(fs.statSync(d).mode & 0o777).toBe(0o700);
  });

  // Spec: Step.PushGitHub S.PushQueue — 50 commits while offline leave one entry, the newest.
  it("50 enqueues leave one entry with the newest sha", () => {
    const d = qdirOf();
    const shas = Array.from({ length: 50 }, (_, i) => i.toString(16).padStart(40, "0"));
    shas.forEach((sha, i) => B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha }, 1000 + i));
    expect(fs.readdirSync(d)).toEqual([B.PUSH_QUEUE_FILE]);
    expect(B.readPushQueue(d)).toEqual({ entry: { repoId: 42, fullName: "octo/demo", sha: shas[49], enqueuedAt: 1049, attempts: 0, nextAttemptAt: 1049, lastCode: null } });
    expect(fs.readFileSync(file(d), "utf8").trim().split("\n")).toHaveLength(1);
  });

  // Spec: Step.PushGitHub S.PushQueue — a write that dies before its rename leaves the old queue whole; a half-written temp file is never read as the queue.
  it("a half-written temp file never replaces the queue", () => {
    const d = qdirOf();
    const old = B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: A }, 1000);
    // The write fails between the sync and the rename.
    expect(() => B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: C }, 2000, () => { throw new Error("stopped here"); })).toThrow("stopped here");
    expect(B.readPushQueue(d)).toEqual({ entry: old });
    expect(fs.readdirSync(d)).toEqual([B.PUSH_QUEUE_FILE]);
    // A stopped process leaves the temp file itself, cut short (the shape of the name is the bridge's own).
    const left = path.join(d, `${B.PUSH_QUEUE_FILE}.tmp-99999-0123456789ab`);
    fs.writeFileSync(left, `{"repoId":42,"fullName":"octo/demo","sha":"${C}","enq`);
    expect(B.readPushQueue(d)).toEqual({ entry: old });
    // The next write removes it and lands whole.
    const next = B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: C }, 3000);
    expect(fs.readdirSync(d)).toEqual([B.PUSH_QUEUE_FILE]);
    expect(B.readPushQueue(d)).toEqual({ entry: next });
    expect(JSON.parse(fs.readFileSync(file(d), "utf8"))).toEqual(next);
  });

  const good = { repoId: 42, fullName: "octo/demo", sha: A, enqueuedAt: 1000, attempts: 0, nextAttemptAt: 1000, lastCode: null };
  // Spec: Step.PushGitHub S.PushQueue — a queue file the bridge did not write is hostile: ignored and reported, never half-believed.
  it.each([
    ["not JSON", "{nope"],
    ["an empty file", ""],
    ["a list", JSON.stringify([good])],
    ["null", "null"],
    ["a short sha", JSON.stringify({ ...good, sha: A.slice(0, 39) })],
    ["an upper-case sha", JSON.stringify({ ...good, sha: "A".repeat(40) })],
    ["a sha with an option in it", JSON.stringify({ ...good, sha: "--mirror".padEnd(40, "0") })],
    ["a branch name for a sha", JSON.stringify({ ...good, sha: "main" })],
    ["a fullName that climbs", JSON.stringify({ ...good, fullName: "octo/.." })],
    ["a fullName with a host", JSON.stringify({ ...good, fullName: "other.example.test/octo/demo" })],
    ["a fullName ending in .git", JSON.stringify({ ...good, fullName: "octo/demo.git" })],
    ["a fullName that is a URL", JSON.stringify({ ...good, fullName: "https://other.example.test/x" })],
    ["a repoId of 0", JSON.stringify({ ...good, repoId: 0 })],
    ["a negative repoId", JSON.stringify({ ...good, repoId: -42 })],
    ["a repoId as text", JSON.stringify({ ...good, repoId: "42" })],
    ["a repoId with a fraction", JSON.stringify({ ...good, repoId: 42.5 })],
    ["a token-looking extra field", JSON.stringify({ ...good, token: "tok_0123456789abcdefghijklmnopqrstuvwxyz" })],
    ["an extra header field", JSON.stringify({ ...good, extraHeader: "Authorization: Basic eA==" })],
    ["an extra url field", JSON.stringify({ ...good, url: "https://other.example.test/octo/demo.git" })],
    ["a missing field", JSON.stringify({ ...good, lastCode: undefined })],
    ["an unknown lastCode", JSON.stringify({ ...good, lastCode: "fatal: some stderr" })],
    ["attempts as text", JSON.stringify({ ...good, attempts: "1" })],
    ["a negative time", JSON.stringify({ ...good, nextAttemptAt: -1 })],
    ["1 MB of padding around a good entry", JSON.stringify(good) + " ".repeat(1024 * 1024)],
    ["4097 bytes", JSON.stringify(good) + " ".repeat(4097 - JSON.stringify(good).length)],
  ])("refuses a hostile queue file: %s", (_what, text) => {
    const d = qdirOf();
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(file(d), text);
    const r = B.readPushQueue(d);
    expect(r.entry).toBe(null);
    expect(typeof r.problem).toBe("string");
    // The report never quotes the file.
    expect(r.problem).not.toMatch(/tok_|other|Authorization|octo/);
    // A hostile file does not stop the queue: the next enqueue replaces it, and a clear removes it.
    const e = B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: C }, 2000);
    expect(B.readPushQueue(d)).toEqual({ entry: e });
    fs.writeFileSync(file(d), text);
    expect(B.clearPushQueue(d, C)).toBe(true);
    expect(fs.existsSync(file(d))).toBe(false);
  });

  // Spec: Step.PushGitHub S.PushQueue — exactly 4096 bytes of a good entry is still inside the bridge's own size limit, not hostile.
  it("reads a good entry of exactly 4 KB", () => {
    const d = qdirOf();
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(file(d), JSON.stringify(good) + " ".repeat(4096 - JSON.stringify(good).length));
    expect(B.readPushQueue(d)).toEqual({ entry: good });
  });

  // Spec: Step.PushGitHub S.PushQueue — a link in the queue's place is never read through and never written through.
  it("refuses a queue file that is a link, and replaces the link itself (never its target)", (ctx) => {
    const d = qdirOf();
    fs.mkdirSync(d, { recursive: true });
    const target = path.join(path.dirname(d), "elsewhere.json");
    fs.writeFileSync(target, JSON.stringify(good));
    try {
      fs.symlinkSync(target, file(d));
    } catch {
      // Windows without the right to make links: nothing to test here.
      return ctx.skip();
    }
    const r = B.readPushQueue(d);
    expect(r.entry).toBe(null);
    expect(r.problem).toMatch(/link/);
    const e = B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: C }, 2000);
    expect(fs.lstatSync(file(d)).isSymbolicLink()).toBe(false);
    expect(B.readPushQueue(d)).toEqual({ entry: e });
    expect(JSON.parse(fs.readFileSync(target, "utf8"))).toEqual(good);
    // The log in the same way: a link in its place is removed, and its target stays as it was.
    fs.symlinkSync(target, path.join(d, B.PUSH_LOG_FILE));
    B.appendPushLog(d, { at: 1000, sha: C, outcome: "pushed", branch: "main", ms: 5, attempts: 1 });
    expect(fs.lstatSync(path.join(d, B.PUSH_LOG_FILE)).isSymbolicLink()).toBe(false);
    expect(JSON.parse(fs.readFileSync(target, "utf8"))).toEqual(good);
  });

  // Spec: Step.PushGitHub S.PushQueue — nothing but a checked commit, repository id and name can be queued, and a caller's extra fields never reach the disk.
  it("enqueue refuses what the bridge would not push, and writes only its seven fields", () => {
    const d = qdirOf();
    for (const bad of [{ repoId: 0, fullName: "octo/demo", sha: A }, { repoId: 42, fullName: "octo/..", sha: A }, { repoId: 42, fullName: "octo/demo", sha: "main" }, { repoId: "42", fullName: "octo/demo", sha: A }]) expect(() => B.enqueuePush(d, bad, 1000)).toThrow();
    expect(fs.existsSync(file(d))).toBe(false);
    B.enqueuePush(d, { repoId: 42, fullName: "octo/demo", sha: A, token: CANARY, stderr: "fatal: x" }, 1000);
    const text = fs.readFileSync(file(d), "utf8");
    expect(text).not.toContain(CANARY);
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(["attempts", "enqueuedAt", "fullName", "lastCode", "nextAttemptAt", "repoId", "sha"]);
    expect(() => B.markAttempt(d, { sha: A, code: "fatal: raw stderr", nextAttemptAt: 2000 })).toThrow();
    expect(B.readPushQueue(d).entry).toMatchObject({ attempts: 0, lastCode: null });
  });

  // Spec: Step.PushGitHub S.PushLog — one line per try for the latency and reliability meters, and nothing in it but checked fields.
  it("the push log takes only rows of its own shape, one JSON line each", () => {
    const d = qdirOf();
    B.appendPushLog(d, { at: Date.UTC(2026, 11, 5, 12), sha: A, outcome: "network", ms: 1200, attempts: 1 });
    B.appendPushLog(d, { at: Date.UTC(2026, 11, 5, 12, 0, 4), sha: A, outcome: "pushed", branch: "gilb/sync-2026-12-05-2", ms: 800, attempts: 2, token: CANARY, detail: "fatal: x" });
    expect(readJsonLines(path.join(d, B.PUSH_LOG_FILE), { mustExist: true })).toEqual([
      { at: "2026-12-05T12:00:00.000Z", sha: A, outcome: "network", ms: 1200, attempts: 1 },
      { at: "2026-12-05T12:00:04.000Z", sha: A, outcome: "pushed", branch: "gilb/sync-2026-12-05-2", ms: 800, attempts: 2 },
    ]);
    for (const bad of [
      { at: 1, sha: "main", outcome: "pushed", ms: 1, attempts: 1 },
      { at: 1, sha: A, outcome: "fatal: Authentication failed", ms: 1, attempts: 1 },
      { at: 1, sha: A, outcome: "pushed", branch: "refs/heads/x\n{}", ms: 1, attempts: 1 },
      { at: 1, sha: A, outcome: "pushed", branch: "main", ms: -1, attempts: 1 },
      { at: "now", sha: A, outcome: "pushed", ms: 1, attempts: 1 },
    ]) expect(() => B.appendPushLog(d, bad)).toThrow();
    expect(readJsonLines(path.join(d, B.PUSH_LOG_FILE), { mustExist: true })).toHaveLength(2);
  });
});

describe("pushOnce with real git and a local bare repo as the remote", () => {
  /** A plain git of the person, with the project's own config and hooks in force: the control that shows a trap is live. */
  const personGit = (cwd, args, home) => execFileSync("git", args, { cwd, env: { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", LC_ALL: "C", ...(win ? { SystemRoot: process.env.SystemRoot } : {}) }, stdio: "ignore" });

  // Spec: Step.PushGitHub S.PushMain — the first saved commit lands on main, and the next one fast-forwards it.
  it("the first push lands on main and the second commit fast-forwards", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const r1 = await fx.push(a);
    expect(r1).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.remoteRef("main")).toBe(a);
    // REAL words of this git, as the classifier table records them.
    expect(fx.ends[0].stdout).toMatch(/^\*\t[0-9a-f]{40}:refs\/heads\/main\t\[new branch\]$/m);
    const b = fx.commit("b.txt");
    const r2 = await fx.push(b);
    expect(r2).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.remoteRef("main")).toBe(b);
    expect(fx.ends[1].stdout).toMatch(/^ \t[0-9a-f]{40}:refs\/heads\/main\t[0-9a-f]+\.\.[0-9a-f]+$/m);
    // The same commit again: nothing to do, still a success.
    expect(await fx.push(b)).toMatchObject({ pushed: true, branch: "main" });
    expect(fx.ends[2].stdout).toMatch(/^=\t[0-9a-f]{40}:refs\/heads\/main\t\[up to date\]$/m);
    expect(fx.remoteRefs()).toEqual(["refs/heads/main"]);
    // The exact call: the save's `-c` hardening, then this and nothing more.
    expect(afterConfig(fx.calls[0].args)).toEqual(["push", "--porcelain", "--no-verify", `${fx.base}/octo/demo.git`, `${a}:refs/heads/main`]);
    expect(fx.calls[0].args).toContain("protocol.allow=never");
    expect(fx.calls[0].cwd).toBe(fx.priv);
    expectOnlyAdds(fx.calls);
    // Nothing of the push stays in the bridge's folder, and the project's .git got no remote, no ref of a remote and no fetched object.
    expect(fs.readdirSync(fx.priv).filter((n) => n.startsWith("pushgit-"))).toEqual([]);
    expect(plainGit(fx.folder, ["for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean)).toEqual(["refs/heads/main"]);
    expect(fs.existsSync(path.join(fx.folder, ".git", "FETCH_HEAD"))).toBe(false);
  });

  // Spec: Step.PushGitHub S.PushSyncBranch — main moved on the remote: the commit goes to gilb/sync-<UTC date>, main is untouched, and the day's later commits follow it there.
  it("main moved by another clone: the commit lands on gilb/sync-<date>, main is untouched and nothing is lost", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    await fx.push(a);
    const theirs = moveRemote(fx, "main", "theirs.txt");
    const b = fx.commit("b.txt");
    fx.calls.length = 0;
    fx.ends.length = 0;
    const r = await fx.push(b);
    expect(r).toMatchObject({ pushed: true, branch: SYNC, tries: 2 });
    expect(fx.remoteRef("main")).toBe(theirs);
    expect(fx.remoteRef(SYNC)).toBe(b);
    // REAL words of this git for the refusal (the remote holds a commit this project does not have).
    expect(fx.ends[0].code).not.toBe(0);
    expect(fx.ends[0].stdout).toMatch(/^!\t[0-9a-f]{40}:refs\/heads\/main\t\[rejected\] \((fetch first|non-fast-forward)\)$/m);
    expect(B.classifyPush(fx.ends[0])).toEqual({ kind: "non-ff" });
    // Never fetched: the other clone's commit is still unknown to the project.
    expect(() => plainGit(fx.folder, ["cat-file", "-e", theirs])).toThrow();
    // The rest of the day: main refuses again, the same sync branch fast-forwards.
    const c = fx.commit("c.txt");
    expect(await fx.push(c)).toMatchObject({ pushed: true, branch: SYNC, tries: 2 });
    expect(fx.remoteRef(SYNC)).toBe(c);
    expect(fx.remoteRef("main")).toBe(theirs);
    // Another day gets its own branch.
    const d = fx.commit("d.txt");
    expect(await fx.push(d, { now: () => NOON + 24 * 3600 * 1000 })).toMatchObject({ pushed: true, branch: "gilb/sync-2026-12-06" });
    // The UTC day, not the local one: one second before midnight UTC is still the 5th.
    const e = fx.commit("e.txt");
    expect(await fx.push(e, { now: () => Date.UTC(2026, 11, 5, 23, 59, 59) })).toMatchObject({ pushed: true, branch: SYNC });
    expect(fx.remoteRefs().sort()).toEqual(["refs/heads/gilb/sync-2026-12-05", "refs/heads/gilb/sync-2026-12-06", "refs/heads/main"]);
    expectOnlyAdds(fx.calls);
  });

  // Spec: Step.PushGitHub S.PushSyncBranch — the day's sync branch exists and holds other history: -2 (then -3), and no branch is ever removed or rewritten.
  it("a sync branch that diverged is left alone: the commit goes to -2, then -3, and every old commit stays reachable", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    await fx.push(a);
    const theirMain = moveRemote(fx, "main", "theirs.txt");
    const b = fx.commit("b.txt");
    expect(await fx.push(b)).toMatchObject({ pushed: true, branch: SYNC });
    const theirSync = moveRemote(fx, SYNC, "theirs-sync.txt");
    const c = fx.commit("c.txt");
    expect(await fx.push(c)).toMatchObject({ pushed: true, branch: `${SYNC}-2`, tries: 3 });
    const theirSync2 = moveRemote(fx, `${SYNC}-2`, "theirs-sync2.txt");
    const d = fx.commit("d.txt");
    expect(await fx.push(d)).toMatchObject({ pushed: true, branch: `${SYNC}-3`, tries: 4 });
    expect(fx.remoteRef("main")).toBe(theirMain);
    expect(fx.remoteRef(SYNC)).toBe(theirSync);
    expect(fx.remoteRef(`${SYNC}-2`)).toBe(theirSync2);
    expect(fx.remoteRef(`${SYNC}-3`)).toBe(d);
    // Every commit that was ever a branch tip on the remote is still reachable from some branch.
    const reachable = new Set(plainGit(fx.bare, ["rev-list", "--all"]).split("\n").filter(Boolean));
    for (const sha of [a, theirMain, b, theirSync, c, theirSync2, d]) expect(reachable.has(sha), sha).toBe(true);
    expectOnlyAdds(fx.calls);
  });

  // Spec: Step.PushGitHub S.PushOutcome — git's other wording of the same refusal, "non-fast-forward", is read as the same class (REAL words of this git).
  it("an older commit than the remote's main is refused as non-fast-forward, and main keeps the newer one", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const b = fx.commit("b.txt");
    expect(await fx.push(b)).toMatchObject({ pushed: true, branch: "main" });
    fx.ends.length = 0;
    // The queue never holds an older commit than the one it sent (one entry, the newest); this shows what git says, and that main does not go back.
    expect(await fx.push(a)).toMatchObject({ pushed: true, branch: SYNC, tries: 2 });
    expect(fx.ends[0].stdout).toMatch(/^!\t[0-9a-f]{40}:refs\/heads\/main\t\[rejected\] \(non-fast-forward\)$/m);
    expect(fx.remoteRef("main")).toBe(b);
    expectOnlyAdds(fx.calls);
  });

  // The stand-in below answers with the words git 2.50.1 gave in the two tests above (REAL), for every branch: ten real diverged branches would only repeat them.
  // Spec: Step.PushGitHub S.PushSyncBranch — after main, the day's branch and -2 … -9 all refuse, the push stops (10 tries) and says so.
  it("stops after -9", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const seen = [];
    const r = await fx.push(a, {
      run: async (c) => {
        seen.push(c.args[c.args.length - 1]);
        return { code: 1, stdout: `To x\n!\t${c.args[c.args.length - 1]}\t[rejected] (fetch first)\nDone\n`, stderr: "error: failed to push some refs\n", timedOut: false };
      },
    });
    expect(seen).toEqual(["main", SYNC, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${SYNC}-${n}`)].map((b) => `${a}:refs/heads/${b}`));
    expect(r).toMatchObject({ pushed: false, code: "unknown", retry: false, tries: 10 });
  });

  // Spec: Step.PushGitHub S.PushNoHooks — a pre-push hook of the project, and a core.hooksPath in its .git/config, never run.
  it("a pre-push hook and a core.hooksPath in the project's .git/config never run", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const marker = path.join(fx.root, "HOOK-RAN");
    const hook = `#!/bin/sh\necho ran >> "${marker.replace(/\\/g, "/")}"\nexit 0\n`;
    const own = path.join(fx.folder, ".git", "hooks", "pre-push");
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.writeFileSync(own, hook, { mode: 0o755 });
    const planted = path.join(fx.root, "planted-hooks");
    fs.mkdirSync(planted);
    fs.writeFileSync(path.join(planted, "pre-push"), hook, { mode: 0o755 });
    plainGit(fx.folder, ["config", "core.hooksPath", planted]);
    // The trap is live: a plain git push from this project (to a side repo) runs the planted hook.
    const side = path.join(fx.root, "side.git");
    plainGit(fx.root, ["init", "-q", "--bare", side]);
    personGit(fx.folder, ["push", "-q", side, `${a}:refs/heads/ctl`], fx.root);
    expect(fs.existsSync(marker)).toBe(true);
    fs.rmSync(marker);
    expect(await fx.push(a)).toMatchObject({ pushed: true, branch: "main" });
    expect(fx.remoteRef("main")).toBe(a);
    expect(fs.existsSync(marker)).toBe(false);
  });

  // Spec: Step.PushGitHub S.PushUrl — url.insteadOf, pushInsteadOf, a remote and a pushurl in the project's own .git/config do not move the push: it goes where the URL says.
  it("the project's own url.insteadOf, remote and pushurl settings do not redirect the push", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const decoyRoot = path.join(fx.root, "decoy");
    const decoy = path.join(decoyRoot, "octo", "demo.git");
    fs.mkdirSync(path.dirname(decoy), { recursive: true });
    plainGit(fx.root, ["init", "-q", "--bare", decoy]);
    const decoyBase = pathToFileURL(decoyRoot).href;
    const url = `${fx.base}/octo/demo.git`;
    for (const [k, v] of [
      [`url.${decoyBase}/.insteadOf`, `${fx.base}/`],
      [`url.${decoyBase}/.pushInsteadOf`, `${fx.base}/`],
      ["remote.origin.url", `${decoyBase}/octo/demo.git`],
      ["remote.origin.pushurl", `${decoyBase}/octo/demo.git`],
      ["remote.pushDefault", "origin"],
      ["branch.main.remote", "origin"],
      ["branch.main.pushRemote", "origin"],
      ["credential.helper", "store"],
    ]) plainGit(fx.folder, ["config", k, v]);
    // The trap is live: a plain git push of the same URL from this project lands in the other repo.
    personGit(fx.folder, ["-c", "protocol.file.allow=always", "push", "-q", url, `${a}:refs/heads/ctl`], fx.root);
    const decoyRefs = () => plainGit(decoy, ["for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean);
    expect(decoyRefs()).toEqual(["refs/heads/ctl"]);
    expect(fx.remoteRefs()).toEqual([]);
    const cfgBefore = fs.readFileSync(path.join(fx.folder, ".git", "config"), "utf8");
    expect(await fx.push(a)).toMatchObject({ pushed: true, branch: "main" });
    expect(fx.remoteRefs()).toEqual(["refs/heads/main"]);
    expect(fx.remoteRef("main")).toBe(a);
    expect(decoyRefs()).toEqual(["refs/heads/ctl"]);
    // And the project's config is as it was: the push wrote nothing into it.
    expect(fs.readFileSync(path.join(fx.folder, ".git", "config"), "utf8")).toBe(cfgBefore);
  });

  // Spec: P.Sec.CredentialIsolation (Step.PushGitHub, PR4b-1 A) — the push child's home is the bridge's own empty folder, so a login in the person's .netrc and the settings in their
  // .gitconfig (credential.helper, url.insteadOf) are not used; `git config --list --show-origin` under the child's own environment names no file of the person's home.
  // MOCK: a local bare repo over file:. What this cannot show is curl reading .netrc over https (there is no https remote here, UNPROVEN until the fake HTTP remote of PR4b-2);
  // it shows the step before: the HOME curl would look in holds no .netrc, while the person's home does.
  it("a .netrc and a .gitconfig in the person's home are not used: the child's home is the bridge's empty folder, and only the four proxy names arrive", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const url = `${fx.base}/octo/demo.git`;
    const decoyRoot = path.join(fx.root, "decoy");
    const decoy = path.join(decoyRoot, "octo", "demo.git");
    fs.mkdirSync(path.dirname(decoy), { recursive: true });
    plainGit(fx.root, ["init", "-q", "--bare", decoy]);
    const decoyBase = pathToFileURL(decoyRoot).href;
    const decoyRefs = () => plainGit(decoy, ["for-each-ref", "--format=%(refname)"]).split("\n").filter(Boolean);
    // The home of the person in this test: what the bridge's own HOME names.
    const personHome = path.join(fx.root, "person-home");
    fs.mkdirSync(path.join(personHome, ".config", "git"), { recursive: true });
    // Both names curl knows (`_netrc` is the Windows one).
    for (const n of [".netrc", "_netrc"]) fs.writeFileSync(path.join(personHome, n), "machine github.com login person password netrc-PASSWORD-5c1d\n", { mode: 0o600 });
    for (const file of [path.join(personHome, ".gitconfig"), path.join(personHome, ".config", "git", "config")]) {
      for (const [k, v] of [["credential.helper", "store-OF-THE-PERSON"], [`url.${decoyBase}/.insteadOf`, `${fx.base}/`], [`url.${decoyBase}/.pushInsteadOf`, `${fx.base}/`]]) plainGit(fx.root, ["config", "--file", file, k, v]);
    }
    // The trap is live: a git that has this home sends the same URL to the other repository.
    personGit(fx.folder, ["-c", "protocol.file.allow=always", "push", "-q", url, `${a}:refs/heads/ctl`], personHome);
    expect(decoyRefs()).toEqual(["refs/heads/ctl"]);
    expect(fx.remoteRefs()).toEqual([]);

    const bridgeEnv = {
      ...process.env, HOME: personHome, USERPROFILE: personHome, XDG_CONFIG_HOME: path.join(personHome, ".config"),
      HTTPS_PROXY: "http://proxy.example.test:3128", https_proxy: "http://proxy.example.test:3129", NO_PROXY: "localhost", no_proxy: "127.0.0.1",
      HTTP_PROXY: "http://plain.example.test", http_proxy: "http://plain.example.test", ALL_PROXY: "socks5://all.example.test", all_proxy: "socks5://all.example.test",
      GIT_ASKPASS: path.join(personHome, "askpass"), SSH_ASKPASS: path.join(personHome, "askpass"), SSH_AUTH_SOCK: path.join(personHome, "agent.sock"), GIT_SSH_COMMAND: "ssh -i other", GIT_SSL_NO_VERIFY: "1", SSL_CERT_FILE: path.join(personHome, "ca.pem"),
    };
    // What git ITSELF reads under the child's exact environment, asked while the push's private git dir still exists (it is removed when pushOnce returns).
    const listings = [];
    const run = async (c) => {
      listings.push(execFileSync(c.bin, ["config", "--list", "--show-origin"], { cwd: c.cwd, env: c.env, encoding: "utf8" }));
      return fx.run(c);
    };
    expect(await fx.push(a, { env: bridgeEnv, proxy: B.pushProxyEnv(bridgeEnv), run })).toMatchObject({ pushed: true, branch: "main", tries: 1 });

    // The push went where the URL says, not where the person's insteadOf points.
    expect(fx.remoteRef("main")).toBe(a);
    expect(decoyRefs()).toEqual(["refs/heads/ctl"]);
    // git on Windows prints a path with either slash and in the letter case it was given: compare without both.
    const norm = (t) => (win ? t.replace(/\\/g, "/").toLowerCase() : t);
    expect(listings).toHaveLength(1);
    const lines = listings[0].split("\n").filter(Boolean);
    // Known answer for the listing itself: it does show the config the bridge gave (so an empty listing cannot pass as a clean one).
    expect(lines.some((l) => l.startsWith("command line:") && l.includes("credential.helper="))).toBe(true);
    // Never printed on a failure: the listing holds the token's header.
    expect(norm(listings[0]).includes(norm(personHome))).toBe(false);
    expect(listings[0].includes("store-OF-THE-PERSON")).toBe(false);
    expect(/insteadof/i.test(listings[0])).toBe(false);
    // Every setting comes from the bridge: the config values it passed, or the config file of the private git dir it wrote. No system file, no global file.
    // Not asserted on Windows, and so UNPROVEN there: whether Git for Windows reads a machine-wide file of its own (under ProgramData) with the system config off was never
    // measured, and this test must not fail on a file that is not the person's. The three checks above (nothing of the person's home) hold on every system.
    const origins = [...new Set(lines.map((l) => l.split("\t")[0]))];
    if (!win) expect(origins.every((o) => o === "command line:" || (o.startsWith("file:") && norm(o.slice(5)).startsWith(norm(fx.priv)))), JSON.stringify(origins.map((o) => o.slice(0, 5)))).toBe(true);

    // The child's home: <the project's push folder>/home, the bridge's own, empty before and after the push.
    const env = fx.calls[0].env;
    const childHome = path.join(B.pushStateDir(fx.priv, path.join(fx.folder, ".git")), "home");
    expect(env.HOME).toBe(childHome);
    expect(env.USERPROFILE).toBe(childHome);
    expect(env.XDG_CONFIG_HOME).toBe(childHome);
    expect(fs.readdirSync(childHome)).toEqual([]);
    // The folder's mode is POSIX-only (Windows keeps no such bits).
    if (!win) expect(fs.statSync(childHome).mode & 0o777).toBe(0o700);
    for (const n of [".netrc", "_netrc"]) {
      expect(fs.existsSync(path.join(personHome, n))).toBe(true);
      expect(fs.existsSync(path.join(childHome, n))).toBe(false);
    }
    // No value of the child's environment names the person's home, so nothing in it (askpass, agent socket, CA file) can be found through one.
    for (const [k, v] of Object.entries(env)) expect(norm(String(v)).includes(norm(personHome)), k).toBe(false);
    for (const gone of ["SSH_ASKPASS", "SSH_AUTH_SOCK", "GIT_SSH_COMMAND", "GIT_SSL_NO_VERIFY", "SSL_CERT_FILE", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"]) expect(env, gone).not.toHaveProperty(gone);
    // The askpass switch is the bridge's own empty one, never the person's program.
    expect(env.GIT_ASKPASS).toBe("");
    expect([env.HTTPS_PROXY, env.https_proxy, env.NO_PROXY, env.no_proxy]).toEqual(["http://proxy.example.test:3128", "http://proxy.example.test:3129", "localhost", "127.0.0.1"]);
    // Without the start-time reading the child gets no proxy name at all, whatever the bridge's environment holds at push time.
    const b = fx.commit("b.txt");
    expect(await fx.push(b, { env: bridgeEnv })).toMatchObject({ pushed: true, branch: "main" });
    for (const gone of ["HTTPS_PROXY", "https_proxy", "NO_PROXY", "no_proxy", "HTTP_PROXY", "ALL_PROXY"]) expect(fx.calls[fx.calls.length - 1].env, gone).not.toHaveProperty(gone);
  });

  // Spec: P.Sec.CredentialIsolation (Step.PushGitHub, PR4b-1 A) — the child's home stays empty: with a file in it (a .netrc put there since the last push) no git runs at all.
  it("a home folder with something in it stops the push before any git runs", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    expect(await fx.push(a)).toMatchObject({ pushed: true });
    const home = B.pushHomeDir(B.pushStateDir(fx.priv, path.join(fx.folder, ".git")));
    expect(home.notEmpty).toBe(false);
    fs.writeFileSync(path.join(home.path, ".netrc"), "machine github.com login x password y\n");
    const b = fx.commit("b.txt");
    const before = fx.calls.length;
    const r = await fx.push(b);
    expect(r).toMatchObject({ pushed: false, code: "unknown", retry: false, tries: 0 });
    expect(r.detail).toBe("The bridge's empty home folder is not empty, so nothing was pushed.");
    expect(fx.calls.length).toBe(before);
    expect(fx.remoteRef("main")).toBe(a);
    // Emptied again, the same commit goes out.
    fs.rmSync(path.join(home.path, ".netrc"));
    expect(await fx.push(b)).toMatchObject({ pushed: true, branch: "main" });
    expect(fx.remoteRef("main")).toBe(b);
  });

  // Spec: Step.PushGitHub S.TokenOnlyInEnv — the canary token is in no environment value of the child (on any platform) and nowhere else: not argv, not a file, not the queue or the log, not a result; on success and on failure.
  it("the canary token is absent from argv, the project's .git, the bridge's files, the queue, the log and every returned string", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const qdir = B.pushStateDir(fx.priv, path.join(fx.folder, ".git"));
    const results = [];
    const record = (sha, r, attempts) => {
      results.push(r);
      B.appendPushLog(qdir, { at: NOON, sha, outcome: r.pushed ? "pushed" : r.code, ...(r.pushed ? { branch: r.branch } : {}), ms: r.ms, attempts });
      if (r.pushed) B.clearPushQueue(qdir, sha);
      else B.markAttempt(qdir, { sha, code: r.code, nextAttemptAt: NOON + B.pushBackoffMs(attempts, () => 0.5) });
    };
    // Success.
    B.enqueuePush(qdir, { repoId: REPO.id, fullName: REPO.fullName, sha: a }, NOON);
    record(a, await fx.push(a), 1);
    // A real failure: the repository is not there (REAL words of this git).
    const b = fx.commit("b.txt");
    B.enqueuePush(qdir, { repoId: REPO.id, fullName: REPO.fullName, sha: b }, NOON);
    const missing = await fx.push(b, { repo: { id: 42, fullName: "octo/none" } });
    expect(missing).toMatchObject({ pushed: false, code: "link-broken", retry: false, tries: 1 });
    expect(fx.ends[fx.ends.length - 1].stderr).toMatch(/does not appear to be a git repository/);
    record(b, missing, 1);
    // A real refusal by the remote's own check, whose message says the token back (a remote cannot know it; this one is told it by the test).
    fs.writeFileSync(path.join(fx.bare, "hooks", "pre-receive"), `#!/bin/sh\necho "no: ${CANARY} ${CANARY_B64}" >&2\nexit 1\n`, { mode: 0o755 });
    const refused = await fx.push(b);
    expect(refused).toMatchObject({ pushed: false, code: "rejected", retry: false });
    expect(fx.ends[fx.ends.length - 1].stdout).toMatch(/^!\t[0-9a-f]{40}:refs\/heads\/main\t\[remote rejected\] \(pre-receive hook declined\)$/m);
    expect(fx.ends[fx.ends.length - 1].stderr).toContain(CANARY);
    expect(refused.detail).toContain("[redacted]");
    record(b, refused, 2);
    // A made-up git answer (NOT git's words; it only carries the canary in a URL, the header and a path) to show what a result does with them.
    const madeUp = await fx.push(b, { run: async () => ({ code: 128, stdout: "", stderr: `fatal: unable to access 'https://x-access-token:${CANARY}@github.com/octo/demo.git/': odd\nAuthorization: Basic ${CANARY_B64}\nerror: cannot read ${path.join(fx.folder, "src", "notes.txt")} or ${path.join(fx.priv, "empty")}\n${"x".repeat(2000)}\n`, timedOut: false }) });
    expect(madeUp.pushed).toBe(false);
    expect(madeUp.detail.length).toBeLessThanOrEqual(300);
    expect(madeUp.detail).not.toContain(fx.root);
    record(b, madeUp, 3);

    // 1. argv, working directory and program of every git that ran.
    expect(fx.calls.length).toBe(3);
    for (const c of fx.calls) expect(holdsCanary([c.bin, c.cwd, ...c.args].join("\n"))).toBe(false);
    // 2. the environment: no value on any platform (POSIX: the token goes through fd 3; win32: git is given none, the push is in-process).
    for (const c of fx.calls) expect(Object.entries(c.env).filter(([, v]) => holdsCanary(String(v))).map(([k]) => k)).toEqual([]);
    // 2b. a file: remote asks for no login, so there is nothing for fd 3 either (the https and http remotes are covered in gitPushHttp.test.mjs).
    for (const c of fx.calls) expect(c.credential).toBeUndefined();
    // 3. every returned string.
    for (const r of results) expect(holdsCanary(JSON.stringify(r)), JSON.stringify(r)).toBe(false);
    // 4. every file of the project's .git (its config among them), of the bridge's private folder (queue and log among them) and of the remote.
    const files = [...filesUnder(path.join(fx.folder, ".git")), ...filesUnder(fx.priv), ...filesUnder(fx.bare).filter((f) => path.basename(f) !== "pre-receive")];
    expect(files).toContain(path.join(fx.folder, ".git", "config"));
    expect(files).toContain(path.join(qdir, B.PUSH_QUEUE_FILE));
    expect(files).toContain(path.join(qdir, B.PUSH_LOG_FILE));
    for (const f of files) expect(holdsCanary(fs.readFileSync(f, "latin1")), f).toBe(false);
    // The queue and the log hold what they should, and no word of git.
    expect(B.readPushQueue(qdir)).toEqual({ entry: { repoId: 42, fullName: "octo/demo", sha: b, enqueuedAt: NOON, attempts: 3, nextAttemptAt: NOON + 8000, lastCode: madeUp.code } });
    const log = readJsonLines(path.join(qdir, B.PUSH_LOG_FILE), { mustExist: true });
    expect(log.map((l) => [l.sha, l.outcome, l.branch, l.attempts])).toEqual([[a, "pushed", "main", 1], [b, "link-broken", undefined, 1], [b, "rejected", undefined, 2], [b, madeUp.code, undefined, 3]]);
    for (const l of log) expect(Object.keys(l).filter((k) => !["at", "sha", "outcome", "branch", "ms", "attempts"].includes(k))).toEqual([]);
    expect(fs.readFileSync(path.join(qdir, B.PUSH_LOG_FILE), "utf8")).not.toMatch(/fatal|remote:|Authorization/);
  });

  // Spec: Step.PushGitHub S.PushRefusals — a bad name, id, commit id or token starts no git at all; a bad name or id is a broken link.
  it("refuses before any git runs: bad fullName, changed repo id, bad sha, no token, no repo", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    for (const fullName of ["octo/..", "octo/demo.git", "../../etc", "octo/demo/x", `${"a".repeat(40)}/demo`]) expect(await fx.push(a, { repo: { id: 42, fullName } }), fullName).toMatchObject({ pushed: false, code: "link-broken", tries: 0 });
    for (const id of [0, -1, 1.5, "42", null]) expect(await fx.push(a, { repo: { id, fullName: "octo/demo" } })).toMatchObject({ pushed: false, code: "link-broken", tries: 0 });
    for (const sha of ["main", "HEAD", a.slice(0, 39), `+${a}`, `${a}\n`, "", a.toUpperCase()]) expect(await fx.push(sha), sha).toMatchObject({ pushed: false, code: "unknown", tries: 0 });
    for (const token of ["", undefined, "a\nb"]) expect(await fx.push(a, { token })).toMatchObject({ pushed: false, code: "auth", tries: 0 });
    expect(await fx.push(a, { remoteBase: "https://other.example.test" })).toMatchObject({ pushed: false, code: "link-broken", tries: 0 });
    const empty = path.join(fx.root, "empty-proj");
    fs.mkdirSync(empty);
    expect(await fx.push(a, { folder: empty })).toMatchObject({ pushed: false, code: "unknown", tries: 0 });
    expect(fx.calls).toEqual([]);
    expect(fx.remoteRefs()).toEqual([]);
  });

  // Spec: Step.PushGitHub S.PushRunner — a git that does not end within its limit is stopped with everything it started, and the push counts as a network failure to try again.
  it("runPushGit stops a program that outlives its time limit, and one that cannot start says so", async () => {
    const t0 = Date.now();
    // Node stands in for a git that hangs (a real git has no command that waits for ever without a network).
    const r = await B.runPushGit({ bin: process.execPath, args: ["-e", "process.stdout.write('started');setInterval(()=>{},1000)"], env: process.env, cwd: os.tmpdir(), timeoutMs: 700 });
    expect(r.timedOut).toBe(true);
    expect(Date.now() - t0).toBeLessThan(15000);
    expect(B.classifyPush(r)).toEqual({ kind: "error", code: "network", retry: true });
    const none = await B.runPushGit({ bin: path.join(os.tmpdir(), "no-such-git-here"), args: [], env: process.env, cwd: os.tmpdir(), timeoutMs: 5000 });
    expect(none).toMatchObject({ code: null, timedOut: false, error: "ENOENT" });
    expect(B.classifyPush(none)).toEqual({ kind: "error", code: "unknown", retry: false });
  });
});

// Spec: Step.TokenOutOfEnv — runPushGit with a credential: fd 3 is a private socketpair; a program that never reads it, one that cannot start and one that outlives its limit all end cleanly.
describe.skipIf(win)("runPushGit with a credential on fd 3", () => {
  const CRED = `username=x-access-token\npassword=${CANARY}\n`;
  const base = { env: process.env, cwd: os.tmpdir() };
  it("hands the credential to the program on fd 3, and not in its environment or arguments", async () => {
    const code = "const fs=require('node:fs');process.stdout.write(JSON.stringify({fd3:fs.readFileSync(3,'utf8'),env:JSON.stringify(process.env),argv:process.argv.join(' ')}))";
    const r = await B.runPushGit({ ...base, bin: process.execPath, args: ["-e", code], timeoutMs: 10000, credential: CRED });
    expect(r).toMatchObject({ code: 0, timedOut: false });
    const got = JSON.parse(r.stdout);
    expect(got.fd3).toBe(CRED);
    expect(holdsCanary(got.env) || holdsCanary(got.argv)).toBe(false);
  });
  it("a program that never reads fd 3 and exits at once ends normally (no EPIPE crash)", async () => {
    const errors = [];
    const onErr = (e) => errors.push(e);
    process.on("uncaughtException", onErr);
    process.on("unhandledRejection", onErr);
    try {
      // A big credential, so the write cannot all sit in the socket's buffer before the program is gone.
      for (const credential of [CRED, `${CRED}${"x".repeat(1024 * 1024)}`]) {
        const r = await B.runPushGit({ ...base, bin: process.execPath, args: ["-e", "process.exit(0)"], timeoutMs: 10000, credential });
        expect(r).toMatchObject({ code: 0, timedOut: false });
      }
      await new Promise((res) => setTimeout(res, 200));
      expect(errors).toEqual([]);
    } finally {
      process.off("uncaughtException", onErr);
      process.off("unhandledRejection", onErr);
    }
  });
  it("a program that cannot start says so with its error code", async () => {
    const r = await B.runPushGit({ ...base, bin: path.join(os.tmpdir(), "no-such-git-here"), args: [], timeoutMs: 5000, credential: CRED });
    expect(r).toMatchObject({ code: null, timedOut: false });
    expect(r.error).toBe("ENOENT");
  });
  it("a program that outlives the limit ends as timedOut", async () => {
    const r = await B.runPushGit({ ...base, bin: process.execPath, args: ["-e", "setInterval(()=>{},1000)"], timeoutMs: 700, credential: CRED });
    expect(r.timedOut).toBe(true);
  });
});

describe("pushOnce with a whole-run limit (deadlineAt)", () => {
  /** A stand-in for git that answers with words a real git gave (REAL rows of classifyPush, see above), after `waitMs`. Every call is written down. */
  const standIn = (fx, answers, waitMs = 0) => async (c) => {
    fx.calls.push(c);
    if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
    const sha = /([0-9a-f]{40}):refs/.exec(c.args.at(-1))[1];
    const kind = answers[fx.calls.length - 1] ?? "pushed";
    return kind === "pushed"
      ? { code: 0, stdout: `*\t${sha}:${c.args.at(-1).split(":")[1]}\t[new branch]\nDone\n`, stderr: "", timedOut: false }
      : { code: 1, stdout: `!\t${sha}:${c.args.at(-1).split(":")[1]}\t[rejected] (fetch first)\nDone\n`, stderr: "", timedOut: false };
  };

  // Spec: P.Sec.TokenLife (Step.PushGitHub, PR4b-2 ruling 1) — without a limit the call is as PR4a left it: each git gets PUSH_TIMEOUT_MS.
  it("gives each git its usual limit when no deadline is set", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const r = await fx.push(a, { run: standIn(fx, ["non-ff", "pushed"]) });
    expect(r).toMatchObject({ pushed: true, branch: `gilb/sync-${new Date(NOON).toISOString().slice(0, 10)}`, tries: 2 });
    expect(fx.calls.map((c) => c.timeoutMs)).toEqual([B.PUSH_TIMEOUT_MS, B.PUSH_TIMEOUT_MS]);
  });

  // Spec: P.Sec.TokenLife (PR4b-2 ruling 1) — each git gets what is left of the whole run, never more than its usual limit.
  it("gives a git only what is left of the whole run", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    expect(B.PUSH_MIN_START_MS).toBe(10_000);
    const r = await fx.push(a, { run: standIn(fx, ["pushed"]), deadlineAt: Date.now() + 30_000 });
    expect(r).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.calls[0].timeoutMs).toBeLessThanOrEqual(30_000);
    expect(fx.calls[0].timeoutMs).toBeGreaterThan(20_000);
    // A far deadline changes nothing.
    await fx.push(a, { run: standIn(fx, ["x", "pushed"]), deadlineAt: Date.now() + 3_600_000 });
    expect(fx.calls[1].timeoutMs).toBe(B.PUSH_TIMEOUT_MS);
  });

  // Spec: P.Sec.TokenLife (PR4b-2 ruling 1) — a git is not started with less than 10 s of the run left; the answer says "deadline" and nothing was pushed.
  it("starts no git with less than the minimum left, and says so", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    for (const leftMs of [9_000, 0, -5_000]) {
      const r = await fx.push(a, { run: standIn(fx, ["pushed"]), deadlineAt: Date.now() + leftMs });
      expect(r, String(leftMs)).toMatchObject({ pushed: false, code: "network", retry: true, deadline: true, tries: 0 });
    }
    expect(fx.calls).toEqual([]);
    expect(fx.remoteRefs()).toEqual([]);
  });

  // Spec: P.Sec.TokenLife (PR4b-2 ruling 1) — main was refused and the time is up: the sync branch is not tried, and the answer is "deadline", not a refusal.
  it("stops between two branches when the time is up", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    // The stand-in answers "main holds other history" after 300 ms; the run had 400 ms and needs 250 ms to start a git.
    const r = await fx.push(a, { run: standIn(fx, ["non-ff", "pushed"], 300), deadlineAt: Date.now() + 400, minStartMs: 250 });
    expect(r).toMatchObject({ pushed: false, code: "network", retry: true, deadline: true, tries: 1 });
    expect(afterConfig(fx.calls[0].args)[4]).toBe(`${a}:refs/heads/main`);
    expect(fx.calls).toHaveLength(1);
  });

  // Spec: P.Sec.TokenLife (PR4b-2 ruling 1) — a git that hangs is ended at the whole-run limit (not after its own 2 minutes), with the wall time to show it.
  it("ends a hanging git at the deadline: wall time, one try, 'deadline'", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    const t0 = Date.now();
    // Node stands in for a git that hangs, run by the real runner with the limit pushOnce gave it.
    const hang = (c) => {
      fx.calls.push(c);
      return B.runPushGit({ ...c, bin: process.execPath, args: ["-e", "setInterval(()=>{},1000)"], env: process.env });
    };
    const r = await fx.push(a, { run: hang, deadlineAt: Date.now() + 1500, minStartMs: 500 });
    const wall = Date.now() - t0;
    console.log(`[deadline] hanging git ended after ${wall} ms (limit 1500 ms), limit given ${fx.calls[0].timeoutMs} ms`);
    expect(r).toMatchObject({ pushed: false, code: "network", retry: true, deadline: true, tries: 1 });
    expect(fx.calls[0].timeoutMs).toBeLessThanOrEqual(1500);
    expect(wall).toBeGreaterThanOrEqual(1000);
    expect(wall).toBeLessThan(20_000);
    expect(fx.remoteRefs()).toEqual([]);
  });
});

describe("a try that the deadline stopped after the remote took the commit", () => {
  // Spec: Step.PushGitHub.4b3.P1 — the deadline stops a try after the remote already took the commit (real git, a post-receive hook that outlasts the run): the answer is "deadline",
  // and the next try reports pushed, to main, and does not fail on "already there".
  it("the next try after a deadline that came too late reports pushed to main", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    // The ref is updated BEFORE post-receive runs, and the pushing git waits for the hook to end. So the remote has the commit when the run's time is up.
    fs.writeFileSync(path.join(fx.bare, "hooks", "post-receive"), "#!/bin/sh\nsleep 20\n", { mode: 0o755 });
    // 3 s of run: the default 5 s test limit allows no more. On a loaded Windows runner (6 to 8 s for an ordinary test) the push may not reach the remote in 3 s: UNPROVEN there.
    const first = await fx.push(a, { deadlineAt: Date.now() + 3_000, minStartMs: 500 });
    expect(first).toMatchObject({ pushed: false, code: "network", retry: true, deadline: true, tries: 1 });
    // The remote took it all the same.
    expect(fx.remoteRef("main")).toBe(a);
    // The next try: git says the ref is up to date (REAL words: "=\t<sha>:refs/heads/main\t[up to date]", exit 0), and that is a push that went through, on main.
    const second = await fx.push(a, {});
    expect(second).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(fx.ends.at(-1).stdout).toMatch(/^=\t[0-9a-f]{40}:refs\/heads\/main\t\[up to date\]$/m);
    expect(fx.remoteRefs()).toEqual(["refs/heads/main"]);
    expect(fx.remoteRef("main")).toBe(a);
    expect(fsckOk(fx.bare)).toBe(true);
  });
});

describe("the empty config file of a push", () => {
  // Spec: Step.PushGitHub.4b3.P6 — each push gets its own empty git config file inside its own pushgit-<pid>-<12 hex> folder, and never rewrites the one file the save also uses
  // (gitEmptyFile's `<private>/empty`, which is a shared file on Windows). `platform: "win32"` makes gitEmptyFile use that shared file, so here the old code would cut a planted one.
  it("gives the push its own empty file in its own pushgit folder and leaves the shared one as it was", async () => {
    const fx = fixture();
    const a = fx.commit("a.txt");
    fs.mkdirSync(fx.priv, { recursive: true });
    const shared = path.join(fx.priv, "empty");
    fs.writeFileSync(shared, "the save's own file, not empty here\n");
    const before = fs.statSync(shared);
    const seen = [];
    const run = async (c) => {
      const f = c.env.GIT_CONFIG_GLOBAL;
      seen.push({ file: f, text: fs.readFileSync(f, "utf8"), size: fs.statSync(f).size, args: c.args });
      return { code: 0, stdout: `*\t${c.args.at(-1)}\t[new branch]\nDone\n`, stderr: "", timedOut: false };
    };
    expect(await fx.push(a, { platform: "win32", run })).toMatchObject({ pushed: true, branch: "main" });
    expect(await fx.push(a, { platform: "win32", run })).toMatchObject({ pushed: true });
    expect(seen).toHaveLength(2);
    for (const x of seen) {
      // Inside a folder of this push, named for this process, one level under the private folder; empty when git reads it.
      expect(path.basename(x.file)).toBe("empty");
      expect(path.basename(path.dirname(x.file))).toMatch(new RegExp(`^pushgit-${process.pid}-[0-9a-f]{12}$`));
      expect(path.dirname(path.dirname(x.file))).toBe(fx.priv);
      expect(x.size).toBe(0);
      // The same file is the attributes and the config of every `-c` the hardening passes.
      expect(x.args.some((arg) => arg.includes(x.file))).toBe(true);
    }
    // Two pushes, two files.
    expect(seen[0].file).not.toBe(seen[1].file);
    // The shared file was not opened for writing: same content, same file, same time.
    const after = fs.statSync(shared);
    expect(fs.readFileSync(shared, "utf8")).toBe("the save's own file, not empty here\n");
    expect([after.ino, after.mtimeMs, after.size]).toEqual([before.ino, before.mtimeMs, before.size]);
    // And the push's own folder is gone after the push.
    expect(fs.readdirSync(fx.priv).filter((n) => n.startsWith("pushgit-"))).toEqual([]);
  });
});
