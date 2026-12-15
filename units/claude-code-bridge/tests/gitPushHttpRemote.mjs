/**
 * TEST HELPER of gitPushHttp.test.mjs. MOCK: a local http server that stands in for GitHub's https git endpoint.
 *
 * It sits in front of `git http-backend` (git's own CGI program) and answers 401 to every request whose `Authorization` header is not exactly
 * `Basic base64("x-access-token:<token>")`; with that header it hands the request to the CGI, so a real `git push` over http runs against a real bare repository.
 * Rule_Code_testing.FakePlatform: "A fake that refuses or allows something the live platform was never measured to do is a guess: label it so in the test."
 * So what this fake claims is labelled: GitHub's installation-token login IS Basic with the user `x-access-token` (written from GitHub's documentation, NOT measured in this repo);
 * that GitHub answers 401 for a wrong token and git then fails with the words of PUSH_CLASSIFIERS' "auth" row is what THIS server and a real git do together, not what GitHub does.
 *
 * Listens on 127.0.0.1 only, on a port the system chooses. No GitHub, no network beyond this computer.
 *
 * Step.WinInProcessPush (PR2): this file moved here from src/ (Rule_Code_testing.FileLocation) and gained `override`: a test's own answer for a request, to stand in for what the real
 * http-backend does not do (a 3xx, a 413, a login page, a stall, a result that is too large). Those answers are WRAPPER BEHAVIOUR: GUESSES about what GitHub does, not measured on GitHub
 * (Rule_Code_testing.FakePlatform). What the real http-backend answers (the advertisement, the report-status of a real receive-pack) is git's own.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";

/** True when this git has no `git http-backend` (its CGI program): the one reason the test about the http remote is skipped. */
export function gitHttpBackendMissing() {
  let missing = true;
  try {
    const exec = execFileSync("git", ["--exec-path"], { encoding: "utf8" }).trim();
    missing = !fs.existsSync(path.join(exec, process.platform === "win32" ? "git-http-backend.exe" : "git-http-backend"));
  } catch (err) {
    // dropped on purpose: no git at all counts as "missing"; on CI that is refused just below, with this error as the cause.
    if (process.env.CI) throw new Error("git --exec-path failed on CI: the http-backend tests must run there.", { cause: err });
  }
  // On CI a skip would read as green with nothing tested (Step.WinInProcessPush is proven on Windows only there): refuse instead.
  if (missing && process.env.CI) throw new Error("git-http-backend is missing on this CI runner: the http-backend tests must run there, not skip.");
  return missing;
}

/**
 * @param {{ root: string; token: string; onRequest?: (req: { method: string; url: string; authorization: string | null }) => void; override?: (req: { method: string; url: string; authorization: string | null; body: Buffer }) => undefined | "stall" | { status: number; headers?: Record<string, string>; body?: Buffer | string }; rewrite?: (req: { method: string; url: string; body: Buffer }) => Buffer | undefined }} o
 *   `root`: the folder that holds <owner>/<name>.git (bare repositories; `http.receivepack` is set by the test). `token`: the one the server accepts.
 *   `rewrite`: may give another body to hand to the real CGI (a test's way to send git a damaged pack); undefined leaves the body as it is.
 *   `override`: asked first for every request; "stall" holds the request open without an answer until the server closes, an object is sent as it is, undefined lets the real path run.
 * @returns {Promise<{ url: string; seen: { method: string; url: string; authorization: string | null; status: number; bodyLength: number; contentType: string | null; contentLength: string | null; closed?: boolean }[]; setToken: (t: string) => void; close: () => Promise<void> }>}
 */
export async function startMockGitHttpRemote(o) {
  let token = o.token;
  const seen = [];
  const emptyFile = process.platform === "win32" ? path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mock-git-empty-")), "empty") : "/dev/null";
  if (process.platform === "win32") fs.writeFileSync(emptyFile, "");
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const sent = Buffer.concat(chunks);
      const body = o.rewrite?.({ method: req.method, url: req.url, body: sent }) ?? sent;
      const authorization = typeof req.headers.authorization === "string" ? req.headers.authorization : null;
      const row = { method: req.method, url: req.url, authorization, status: 0, bodyLength: sent.length, contentType: req.headers["content-type"] ?? null, contentLength: req.headers["content-length"] ?? null };
      seen.push(row);
      const fake = o.override?.({ method: req.method, url: req.url, authorization, body });
      if (fake === "stall") {
        row.status = -1;
        // `closed`: the client's connection ended before any answer (a test of the time limit reads it).
        res.on("close", () => {
          row.closed = true;
        });
        return;
      }
      if (fake) {
        row.status = fake.status;
        res.writeHead(fake.status, fake.headers ?? {});
        res.end(fake.body);
        return;
      }
      try {
        o.onRequest?.({ method: req.method, url: req.url, authorization });
      } catch {
        /* the test's own look at the files must not change the answer */
      }
      const want = `Basic ${Buffer.from(`x-access-token:${token}`, "utf8").toString("base64")}`;
      if (authorization !== want) {
        row.status = 401;
        res.writeHead(401, { "www-authenticate": 'Basic realm="mock-github"', "content-type": "text/plain" });
        res.end("401 mock: not signed in\n");
        return;
      }
      const u = new URL(req.url, "http://127.0.0.1");
      const cgi = spawn("git", ["http-backend"], {
        env: {
          PATH: process.env.PATH,
          HOME: o.root,
          GIT_CONFIG_NOSYSTEM: "1",
          // Git for Windows cannot open the null device as a config file (see gitTestKit.mjs): an empty file of this server's own stands in. UNPROVEN on Windows: not run there.
          GIT_CONFIG_GLOBAL: emptyFile,
          GIT_PROJECT_ROOT: o.root,
          GIT_HTTP_EXPORT_ALL: "1",
          REQUEST_METHOD: req.method,
          PATH_INFO: decodeURIComponent(u.pathname),
          QUERY_STRING: u.search.replace(/^\?/, ""),
          CONTENT_TYPE: req.headers["content-type"] ?? "",
          CONTENT_LENGTH: String(body.length),
          ...(req.headers["content-encoding"] ? { HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"]) } : {}),
          // http-backend takes a push only from a signed-in user: this is the signed-in user's name.
          REMOTE_USER: "x-access-token",
          REMOTE_ADDR: "127.0.0.1",
        },
        stdio: ["pipe", "pipe", "pipe"],
      });
      const out = [];
      cgi.stdout.on("data", (c) => out.push(c));
      cgi.stderr.on("data", () => {});
      cgi.on("error", () => {
        row.status = 500;
        res.writeHead(500);
        res.end();
      });
      cgi.on("close", () => {
        const raw = Buffer.concat(out);
        // A CGI answer: header lines, an empty line, the body.
        const m = /\r?\n\r?\n/.exec(raw.toString("latin1"));
        const head = m ? raw.subarray(0, m.index).toString("latin1") : "";
        const payload = m ? raw.subarray(m.index + m[0].length) : raw;
        let status = 200;
        const headers = {};
        for (const line of head.split(/\r?\n/)) {
          const i = line.indexOf(":");
          if (i < 0) continue;
          const k = line.slice(0, i).trim();
          const v = line.slice(i + 1).trim();
          if (k.toLowerCase() === "status") status = Number.parseInt(v, 10) || 200;
          else headers[k] = v;
        }
        row.status = status;
        res.writeHead(status, headers);
        res.end(payload);
      });
      cgi.stdin.on("error", () => {});
      cgi.stdin.end(body);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    seen,
    setToken: (t) => {
      token = t;
    },
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}
