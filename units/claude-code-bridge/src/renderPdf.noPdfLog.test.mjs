// @vitest-environment node
// Spec: diagnosis only. When render_pdf says "Chrome did not make a PDF.", the bridge log gets ONE line that tells how Chrome ended, so the next failure can be read.
// It fixes no failure. All MOCK: a shell script stands in for Chrome. The log line may hold numbers, fixed words and allowlisted stderr marks, never page text, a URL or a path.
import { afterEach, describe, expect, it } from "vitest";
import { EventEmitter } from "node:events";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "nopdflog-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });
function project() {
  const p = path.join(root(), "proj");
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(path.join(p, "a.html"), "<p>x</p>");
  return fs.realpathSync.native(p);
}
/** MOCK chrome: a shell script; $OUT is the file named by --print-to-pdf. */
function fakeChrome(body) {
  const f = path.join(root(), `fake-${Math.random().toString(36).slice(2)}.sh`);
  fs.writeFileSync(f, `#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) OUT="\${a#--print-to-pdf=}";; esac; done\n${body}\n`, { mode: 0o755 });
  return f;
}
/** Run render_pdf with that body as Chrome; returns the answer, the log lines and how long it took. */
async function run(body, over = {}) {
  const lines = [];
  const ownRoot = path.join(root(), "own");
  fs.mkdirSync(ownRoot, { recursive: true });
  const t = Date.now();
  const r = await R.renderPdf({ file: "a.html" }, { project: project(), projectName: "proj", ownRoot, protectedHit: () => null, writeBlock: () => null, platform: "linux", chrome: fakeChrome(body), log: (l) => lines.push(l), ...over });
  return { r, lines, took: Date.now() - t };
}
const NO_PDF = "Chrome did not make a PDF.";
const hasPerl = !spawnSync("perl", ["-e", "1"]).error;

describe.skipIf(process.platform === "win32")("the log line for 'Chrome did not make a PDF.' (MOCK chrome)", () => {
  it("exit 7 and no PDF: the line has the code and the marks, and none of the page text, URL, path or console text, in the log or in the message", async () => {
    const { r, lines } = await run(`cat >&2 <<'EOT'
PAGE-CANARY-7731 the secret sentence of the page
visit http://secret-host.example.com/private?token=CANARY-URL-55
cannot open /Users/someone/Private/CANARY-PATH-91/notes.txt
[1202/101010.5:INFO:CONSOLE(12)] "CANARY-CONSOLE-33", source: http://secret-host.example.com/app.js (12)
[123:456:1202/101010.123456:ERROR:network_service.cc(42)] CANARY-MSG-18 loading http://secret-host.example.com/x failed net_error -324 (13)
[123:456:1202/101010.9:WARNING:content/browser/foo_bar.cc:77] CANARY-MSG-19 something
EOT
exit 7`);
    expect(r).toEqual({ text: NO_PDF, isError: true });
    expect(lines).toHaveLength(1);
    const line = lines[0];
    expect(line).toMatch(/^render_pdf: project=proj no_pdf code=7 signal=none timeout_kill=no ms=\d+ out_file=no out_bytes=0 stderr_bytes=\d+ stderr_dropped=4 marks=/);
    expect(line).toContain("ERROR:network_service.cc:42 net_error -324 (13)");
    expect(line).toContain("WARNING:foo_bar.cc:77");
    for (const canary of ["CANARY", "PAGE-", "secret", "http", "/Users", "Private", "CONSOLE", "notes.txt", "content/browser"]) {
      expect(line, canary).not.toContain(canary);
      expect(r.text, canary).not.toContain(canary);
    }
  });
  it("a file that is not a PDF: same message, and the line says the file was there and how big", async () => {
    const { r, lines } = await run(`printf 'hello' > "$OUT"`);
    expect(r.text).toBe(NO_PDF);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ code=0 signal=none .* out_file=yes out_bytes=5 stderr_bytes=0 stderr_dropped=0 marks=none$/);
  });
  it("killed by a signal: the signal is in the line", async () => {
    const { r, lines } = await run(`kill -TERM $$`);
    expect(r.text).toBe(NO_PDF);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ code=none signal=SIGTERM timeout_kill=no /);
  });
  it("our own timeout keeps its own refusal and writes no such line", async () => {
    const { r, lines } = await run(`sleep 30`, { limits: { timeoutMs: 300 } });
    expect(r.text).toMatch(/^The PDF took longer than \d+ seconds\.$/);
    expect(lines.filter((l) => l.includes("no_pdf"))).toEqual([]);
  });
  it("1 MB of stderr in valid lines: the run ends, all bytes are counted, and the line stays under 3000 characters with at most 20 marks", async () => {
    const { r, lines } = await run(`yes '[1:2:1202/1.1:ERROR:some_file.cc(7)] CANARY-FLOOD' | head -c 1048576 >&2; exit 1`);
    expect(r.text).toBe(NO_PDF);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/ stderr_bytes=1048576 /);
    expect(lines[0].length).toBeLessThan(3000);
    expect(lines[0].split("marks=")[1].split(";")).toHaveLength(20);
    expect(lines[0]).not.toContain("CANARY");
  });
  it("1 MB of stderr in one line with no end: the run ends, and the line stays under 3000 characters", async () => {
    const { r, lines } = await run(`head -c 1048576 /dev/zero | tr '\\000' 'A' >&2; exit 1`);
    expect(r.text).toBe(NO_PDF);
    expect(lines[0]).toMatch(/ stderr_bytes=1048576 stderr_dropped=1 marks=none$/);
    expect(lines[0].length).toBeLessThan(3000);
  });
  it.skipIf(!hasPerl)("a helper outside the process group keeps stderr open after Chrome exits: the run still ends promptly, with the stderr written before", async () => {
    // The helper must have left the group BEFORE Chrome exits, or the group kill takes it; it says so with a file.
    const ready = path.join(root(), "helper-ready");
    const { r, lines, took } = await run(`echo '[1:2:1202/1.1:ERROR:early_mark.cc(5)] x' >&2
perl -e 'use POSIX; setsid(); open(F, ">", $ARGV[0]); close(F); sleep 4' "${ready}" &
while [ ! -f "${ready}" ]; do sleep 0.05; done
exit 3`);
    expect(r.text).toBe(NO_PDF);
    expect(took).toBeLessThan(2000);
    expect(lines[0]).toMatch(/ code=3 /);
    expect(lines[0]).toContain("ERROR:early_mark.cc:5");
  });
  it("success: no such line, only the usual one", async () => {
    const { r, lines } = await run(`printf '%%PDF-1.4 <</Type /Page /P 1>>' > "$OUT"; echo '[1:2:1202/1.1:ERROR:a.cc(1)] x' >&2`);
    expect(r.isError).toBe(false);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^render_pdf: project=proj pages=1 bytes=\d+ ms=\d+$/);
  });
  it("a stand-in child with no stderr: the run ends on exit", async () => {
    const child = new EventEmitter();
    child.pid = undefined;
    child.kill = () => true;
    const spawnFn = () => { setTimeout(() => child.emit("exit", 4, null), 10); return child; };
    const result = await R.runChrome("x", [], root(), {}, 5000, spawnFn);
    expect(result).toMatchObject({ timedOut: false, code: 4, signal: null, stderrBytes: 0 });
    expect(result.stderrTail.length).toBe(0);
  });
});
