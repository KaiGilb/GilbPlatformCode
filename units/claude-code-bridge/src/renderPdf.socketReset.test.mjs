// @vitest-environment node
// Batch X1: the PDF proxy must outlive a Chrome that resets its socket after a CONNECT or an upgrade request.
// Spec: Job.Survival (increment 2, V2): a bridge process that dies on a reset socket ends every running job; the bridge has no uncaughtException handler, so an unhandled socket 'error' is fatal.
// REAL proxy (R.startProxy) and REAL TCP resets (resetAndDestroy sends an RST); no Chrome. The "job" is a real child process that must still be running after the resets.
import { afterEach, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "x1reset-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });
const WIN = process.platform === "win32";

/** Send `raw`, wait until the proxy has answered something, then reset the socket (RST, not FIN). */
const resetAfterAnswer = (port, raw) => new Promise((resolve) => {
  const s = net.connect(port, "127.0.0.1", () => s.write(raw));
  s.on("error", () => {});
  s.once("data", () => { s.resetAndDestroy(); setTimeout(resolve, 25); });
  s.on("close", () => resolve());
});
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe.skipIf(WIN)("render_pdf proxy: a reset socket after CONNECT or upgrade never takes the bridge down", () => {
  for (const [name, raw] of [
    ["CONNECT", "CONNECT 127.0.0.1:9 HTTP/1.1\r\nHost: x\r\n\r\n"],
    ["upgrade", "GET http://report.invalid/tok/a HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"],
  ]) {
    it(`${name}: 20 resets raise no uncaught exception, the proxy still answers, a running child lives on`, async () => {
      fs.mkdirSync(path.join(root(), "proj"));
      fs.writeFileSync(path.join(root(), "proj", "a.html"), "<p>x</p>");
      const site = R.copySite(path.join(root(), "proj", "a.html"), path.join(root(), "site"));
      const rec = [];
      const px = await R.startProxy(site.root, "tok", rec);
      // The running "job": a real process that would be orphaned or killed if the bridge died.
      const job = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], { stdio: "ignore" });
      const uncaught = [];
      const onUncaught = (e) => uncaught.push(e);
      // vitest installs its own handler too; ours records, and the assertion below is what fails the test.
      process.on("uncaughtException", onUncaught);
      try {
        for (let i = 0; i < 20; i++) await resetAfterAnswer(px.port, raw);
        await new Promise((r) => setTimeout(r, 150)); // a late 'error' event
        expect(uncaught.map((e) => `${e.code} ${e.syscall}`), "an unhandled socket error").toEqual([]);
        expect(rec.filter((q) => q.status === 403).length).toBe(20); // the requests really reached the proxy's CONNECT / upgrade handler
        const ok = await new Promise((resolve) => {
          const s = net.connect(px.port, "127.0.0.1", () => s.write(`GET http://report.invalid/tok/a.html HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
          let b = ""; s.on("data", (d) => (b += d)); s.on("close", () => resolve(b)); s.on("error", () => resolve(b));
        });
        expect(ok.startsWith("HTTP/1.1 200")).toBe(true);
        expect(pidAlive(job.pid)).toBe(true);
      } finally {
        process.off("uncaughtException", onUncaught);
        job.kill("SIGKILL");
        await px.close();
      }
    }, 30_000);
  }
});
