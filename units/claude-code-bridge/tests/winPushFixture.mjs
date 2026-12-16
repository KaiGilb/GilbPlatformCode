/**
 * TEST HELPER of the in-process Windows push tests (Step.WinInProcessPush; src/winPush/*.test.mjs). Test code only (Rule_Code_testing.FileLocation: used by two test files, so it lives in tests/).
 * It makes a project with real commits, a bare "remote" behind tests/gitPushHttpRemote.mjs (git http-backend on 127.0.0.1, port 0), and a `push` that calls the bridge's own pushOnce
 * with platform "win32" NAMED (so the in-process path runs on any system; on Windows CI it is the real platform) and spies on every runner call and every spawn.
 * LOOPBACK only; no other network. The token is a made-up string built at run time.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import * as B from "../bridge/bridge.mjs";
import { plainGit } from "../src/gitTestKit.mjs";
import { removeTestDir } from "../src/testTeardown.mjs";
import { startMockGitHttpRemote } from "./gitPushHttpRemote.mjs";

/** A made-up token (no real shape, so only this test's own care is looked at). */
export const TOKEN = `canary-${crypto.randomBytes(10).toString("hex")}-zz`;
/** The Authorization header value the server must see. */
export const BASIC = `Basic ${Buffer.from(`x-access-token:${TOKEN}`).toString("base64")}`;
export const REPO = { id: 4242, fullName: "octo/demo" };
/** The clock that names the day of the sync branch: gilb/sync-2026-12-05. */
export const NOON = Date.UTC(2026, 11, 5, 12, 0, 0);
export const SYNC = "gilb/sync-2026-12-05";
/** True when `text` holds the token in any of the forms it could take. */
export const holdsToken = (text) => [TOKEN, Buffer.from(TOKEN).toString("base64"), Buffer.from(`x-access-token:${TOKEN}`).toString("base64")].some((f) => String(text).includes(f));

/**
 * @param {{ override?: Function; rewrite?: Function }} [o] - Passed to the http-backend wrapper (see tests/gitPushHttpRemote.mjs)
 * @returns {Promise<object>} The fixture: folder, bare, mock, calls (runner), spawns (pack-objects), commit(), push(), remoteRef(), close()
 */
export async function makeFixture(o = {}) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "winpush-fx-")));
  const folder = path.join(root, "proj");
  const remoteRoot = path.join(root, "remote");
  const bare = path.join(remoteRoot, "octo", "demo.git");
  const priv = path.join(root, "priv");
  fs.mkdirSync(folder);
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
  plainGit(bare, ["config", "http.receivepack", "true"]);
  plainGit(folder, ["init", "-q", "-b", "main"]);
  const mock = await startMockGitHttpRemote({ root: remoteRoot, token: TOKEN, ...(o.override ? { override: o.override } : {}), ...(o.rewrite ? { rewrite: o.rewrite } : {}) });
  const fx = { root, folder, bare, priv, mock, calls: [], spawns: [] };
  /** A commit with a file of its own; the commit id. */
  fx.commit = (name, text = name) => {
    fs.writeFileSync(path.join(folder, name), `${text}\n`.repeat(20));
    plainGit(folder, ["add", name]);
    plainGit(folder, ["-c", "user.name=T", "-c", "user.email=t@example.com", "commit", "-q", "-m", name]);
    return plainGit(folder, ["rev-parse", "HEAD"]).trim();
  };
  /** The bridge's pushOnce on the in-process path, with the runner and spawn spied. */
  fx.push = (sha, extra = {}) =>
    B.pushOnce({
      folder, sha, repo: REPO, token: TOKEN, privateDir: priv, now: () => NOON, remoteHttpBase: mock.url, env: process.env, platform: "win32",
      run: async (c) => {
        fx.calls.push(c);
        return B.runPushGit(c);
      },
      ...extra,
      winPush: {
        spawnFn: (bin, args, opts) => {
          fx.spawns.push({ bin, args, opts });
          return spawn(bin, args, opts);
        },
        ...(extra.winPush ?? {}),
      },
    });
  fx.remoteRef = (branch) => {
    try {
      return plainGit(bare, ["rev-parse", "--verify", "-q", `refs/heads/${branch}`]).trim();
    } catch {
      return null;
    }
  };
  /** The remote as it was at first: no ref, no object (the same bare folder, made again). */
  fx.resetRemote = () => {
    fs.rmSync(bare, { recursive: true, force: true });
    plainGit(root, ["init", "-q", "--bare", "-b", "main", bare]);
    plainGit(bare, ["config", "http.receivepack", "true"]);
  };
  fx.remoteBranches = () => plainGit(bare, ["for-each-ref", "--format=%(refname:short)"]).split("\n").filter(Boolean);
  fx.close = async () => {
    await mock.close().catch(() => {});
    await removeTestDir(root).catch(() => {});
  };
  return fx;
}
