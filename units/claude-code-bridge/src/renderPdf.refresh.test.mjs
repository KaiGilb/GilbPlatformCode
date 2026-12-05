// @vitest-environment node
// Spec: PR 301, a page with a meta refresh printed the page it refreshes to, not the page itself (proven with real Chrome). The proxy sends a sandbox directive without allow-scripts, so Chrome ignores the refresh.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "refresh-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });

describe("PR 301 meta refresh: the proxy (no Chrome)", () => {
  it("the HTML response has a sandbox directive whose only token is allow-same-origin", async () => {
    fs.mkdirSync(path.join(root(), "proj"));
    fs.writeFileSync(path.join(root(), "proj", "a.html"), '<meta http-equiv="refresh" content="0;url=other.html"><p>x</p>');
    const site = R.copySite(path.join(root(), "proj", "a.html"), path.join(root(), "site"));
    const px = await R.startProxy(site.root, "tok", []);
    try {
      const reply = await new Promise((res) => {
        const s = net.connect(px.port, "127.0.0.1", () => s.write("GET http://report.invalid/tok/a.html HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n"));
        let t = ""; s.on("data", (d) => (t += d)); s.on("close", () => res(t)); s.on("error", () => res(t));
      });
      expect(reply.startsWith("HTTP/1.1 200")).toBe(true);
      const csp = /^content-security-policy: (.*)$/im.exec(reply)?.[1] ?? "";
      const sandbox = csp.split(";").map((d) => d.trim().split(/\s+/)).find((d) => d[0] === "sandbox");
      expect(sandbox, csp).toEqual(["sandbox", "allow-same-origin"]);
    } finally { await px.close(); }
  });
});

const CHROME = R.findChrome(process.platform, process.env.PATH ?? "", (f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });
// REAL Chrome only on macOS with Chrome, as in renderPdf.qa331.test.mjs.
const C = describe.skipIf(!CHROME || process.platform !== "darwin");
const pagesOf = (n, label) => Array.from({ length: n }, (_, i) => `<div style="page-break-after:always">${label} ${i + 1}</div>`).join("");

C("PR 301 meta refresh: REAL Chrome", () => {
  it("a 3-page page with a meta refresh to a 2-page page in the same folder prints as 3 pages", async () => {
    const p = path.join(root(), "proj");
    fs.mkdirSync(p, { recursive: true });
    fs.writeFileSync(path.join(p, "page.html"), `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=other.html"></head><body>${pagesOf(3, "PAGE")}</body></html>`);
    fs.writeFileSync(path.join(p, "other.html"), `<!doctype html><html><body>${pagesOf(2, "OTHER")}</body></html>`);
    const ownRoot = path.join(root(), "own");
    fs.mkdirSync(ownRoot, { recursive: true });
    const r = await R.renderPdf({ file: "page.html" }, { project: fs.realpathSync.native(p), projectName: "proj", ownRoot, protectedHit: () => null, writeBlock: () => null });
    expect(r.isError, r.text).toBe(false);
    expect(JSON.parse(r.text).pages).toBe(3);
  }, 120_000);
});
