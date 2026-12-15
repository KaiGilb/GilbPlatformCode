// @vitest-environment node
// Step.WinInProcessPush, the pin before the split (Rule_Code_testing.PinFirst): what pushOnce does today with a remote that holds NOTHING yet (a first push), over loopback http.
// LOOPBACK: a Node server on 127.0.0.1 port 0 in front of git's own `git http-backend` (tests/gitPushHttpRemote.mjs); no other network.
// The words "Basic x-access-token" and the 401 are the wrapper's (a GUESS of GitHub, not measured on GitHub). It runs with the platform of the machine, and with "win32" named:
// on POSIX both are `git push`; after Step.WinInProcessPush the named win32 push is done in-process, and the SAME expectations must hold: that is the contract this pins.
import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitHttpBackendMissing, startMockGitHttpRemote } from "../tests/gitPushHttpRemote.mjs";
import * as B from "../bridge/bridge.mjs";
import { plainGit } from "./gitTestKit.mjs";
import { removeTestDir } from "./testTeardown.mjs";

const TOKEN = `gh${"s_"}${crypto.randomBytes(12).toString("hex")}`;
const REPO = { id: 7, fullName: "octo/demo" };
const NOON = Date.UTC(2026, 12 - 1, 5, 12, 0, 0);
const dirs = [];
const servers = [];
afterEach(async () => {
  for (const s of servers.splice(0)) await s.close().catch(() => {});
  for (const d of dirs.splice(0)) await removeTestDir(d).catch(() => {});
});

/** A project with one commit, an EMPTY bare remote behind the loopback server, and the bridge's private folder. */
async function emptyRemote() {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "push-empty-")));
  dirs.push(root);
  const folder = path.join(root, "proj");
  const bare = path.join(root, "remote", "octo", "demo.git");
  fs.mkdirSync(folder);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  plainGit(bare, ["config", "http.receivepack", "true"]);
  plainGit(folder, ["init", "-q", "-b", "main"]);
  fs.writeFileSync(path.join(folder, "a.txt"), "a\n");
  plainGit(folder, ["add", "a.txt"]);
  plainGit(folder, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", "first"]);
  const mock = await startMockGitHttpRemote({ root: path.join(root, "remote"), token: TOKEN });
  servers.push(mock);
  return { folder, bare, mock, priv: path.join(root, "priv"), sha: plainGit(folder, ["rev-parse", "HEAD"]).trim() };
}

describe.skipIf(gitHttpBackendMissing())("pushOnce to an empty remote over loopback http (the first push)", () => {
  // Spec: Step.WinInProcessPush S.EmptyRemote — a first push to a remote with no refs creates main in one try: no non-fast-forward, no fallback branch, the commit is on the remote.
  it.each([["the platform of this machine", undefined], ["win32 named", "win32"]])("%s: pushed to main in one try, and the remote holds the commit", async (_name, platform) => {
    // Wrong reading: an empty remote has no main to be a fast-forward of, so the push is refused or goes to gilb/sync-<date>.
    const r = await emptyRemote();
    const res = await B.pushOnce({ folder: r.folder, sha: r.sha, repo: REPO, token: TOKEN, privateDir: r.priv, now: () => NOON, remoteHttpBase: r.mock.url, env: process.env, ...(platform ? { platform } : {}) });
    expect(res).toMatchObject({ pushed: true, branch: "main", tries: 1 });
    expect(plainGit(r.bare, ["rev-parse", "refs/heads/main"]).trim()).toBe(r.sha);
    expect(plainGit(r.bare, ["for-each-ref", "--format=%(refname)"]).trim()).toBe("refs/heads/main");
    expect(r.mock.seen.some((q) => q.method === "POST" && /git-receive-pack$/.test(q.url) && q.status === 200)).toBe(true);
  });
});
