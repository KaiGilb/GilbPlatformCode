// @vitest-environment node
// Spec: internal error handling, no outside brief. The PDF maker's proxy refuses CONNECT and upgrade requests with a 403. A client that resets the
// connection after that refusal must not end the bridge process. The real startProxy runs in a CHILD node process, so a crash fails an assertion here
// and not a stray error in the test runner. The 403 itself for both kinds is already asserted in renderPdf.qa331.test.mjs ("CONNECT" and "upgrade" lines
// of the proxy test), so it is not asserted again here.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import ts from "typescript";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
afterEach(async () => {
  if (tmp) await removeTestDir(tmp);
  tmp = undefined;
});

// The child runs plain JavaScript on node 20 and 22 alike: renderPdf.ts is transpiled into a temp folder, as signBook.test.mjs and others do.
const CHILD = `
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { startProxy } from "./renderPdf.mjs";
const dir = fs.mkdtempSync(path.join(process.argv[2], "site-"));
const proxy = await startProxy(dir, "tok", []);
console.log("port " + proxy.port);
readline.createInterface({ input: process.stdin }).on("line", async () => { await proxy.close(); process.exit(0); });
`;

const HEADS = {
  connect: "CONNECT a.invalid:443 HTTP/1.1\r\nHost: a.invalid:443\r\n\r\n",
  upgrade: "GET http://a.invalid/ HTTP/1.1\r\nHost: a.invalid\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
};

/** Start the child; resolves with its port, its exit promise and what it wrote to stderr. */
async function startChild() {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "proxyreset-")));
  const js = ts.transpileModule(fs.readFileSync(new URL("./renderPdf.ts", import.meta.url), "utf8"), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 } }).outputText;
  fs.writeFileSync(path.join(tmp, "renderPdf.mjs"), js);
  fs.writeFileSync(path.join(tmp, "child.mjs"), CHILD);
  const child = spawn(process.execPath, [path.join(tmp, "child.mjs"), tmp], { stdio: ["pipe", "pipe", "pipe"] });
  const state = { child, stderr: "", exit: null };
  child.stderr.on("data", (d) => (state.stderr += d));
  state.exited = new Promise((resolve) => child.once("exit", (code, signal) => { state.exit = { code, signal }; resolve(state.exit); }));
  state.port = await new Promise((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (d) => { out += d; const m = /port (\d+)/.exec(out); if (m) resolve(Number(m[1])); });
    state.exited.then(() => reject(new Error("the child ended before it listened: " + state.stderr)));
  });
  return state;
}

/** One client: sends the request, reads the first answer, and (when reset is true) resets the connection. Resolves with the first answer text. */
function client(port, head, reset) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true }, () => s.write(head));
    let first = "";
    s.on("error", reject);
    s.once("data", (d) => {
      first = String(d);
      if (reset) s.resetAndDestroy(); else s.destroy();
    });
    s.once("close", () => resolve(first));
  });
}

describe("the PDF proxy survives a reset after its refusal", () => {
  for (const kind of ["connect", "upgrade"]) {
    it(`${kind}: 20 clients reset after the 403, the proxy still answers and stops cleanly`, async () => {
      const c = await startChild();
      try {
        for (let i = 0; i < 20; i++) expect((await client(c.port, HEADS[kind], true)).startsWith("HTTP/1.1 403")).toBe(true);
        // A 21st client: a dead process would refuse the connection or answer nothing.
        expect((await client(c.port, HEADS[kind], false)).startsWith("HTTP/1.1 403")).toBe(true);
        expect(c.exit).toBe(null);
        c.child.stdin.write("close\n");
        const done = await c.exited;
        expect(done).toEqual({ code: 0, signal: null });
        expect(c.stderr).not.toContain("ECONNRESET");
      } finally {
        c.child.kill();
        await c.exited;
      }
    }, 20000);
  }
});
