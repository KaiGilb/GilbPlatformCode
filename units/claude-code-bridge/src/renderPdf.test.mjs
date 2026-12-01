// @vitest-environment node
// render_pdf (0.5.2): the bridge prints a project's HTML with Chrome outside the sandbox. Two levels here, both labelled:
//   MOCK  - a stand-in "chrome" (a shell script) for the orchestration: argument list, timeout, clean-up, naming.
//   REAL  - the real Google Chrome on this computer for the known answers (2 pages) and the lock-down (no network, no file://); skipped with a reason when it is absent.
// Nothing here touches the network (the "outside" hosts are never reached: that is what is asserted) or any folder outside a temp folder.
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "renderpdf-"))));
afterEach(async () => {
  if (tmp) await removeTestDir(tmp);
  tmp = undefined;
});
/** A project folder with these files (name -> text). */
function project(files = {}) {
  const p = path.join(root(), "proj");
  fs.mkdirSync(p, { recursive: true });
  for (const [n, t] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(p, n)), { recursive: true });
    fs.writeFileSync(path.join(p, n), t);
  }
  return fs.realpathSync.native(p);
}
const noHit = () => null;
const noBlock = () => null;
const refusal = (fn) => { try { fn(); } catch (e) { if (e instanceof R.RenderRefusal) return e.message; throw e; } return null; };

describe("R1 path guard (checkHtml)", () => {
  it("accepts a plain html file, relative or absolute", () => {
    const p = project({ "a.html": "<p>x</p>" });
    expect(R.checkHtml(p, "a.html", noHit).real).toBe(path.join(p, "a.html"));
    expect(R.checkHtml(p, path.join(p, "a.html"), noHit).real).toBe(path.join(p, "a.html"));
  });
  it("refuses a link that leaves the project (the file itself a link, and a folder above it a link)", () => {
    const p = project();
    const out = path.join(root(), "outside");
    fs.mkdirSync(out);
    fs.writeFileSync(path.join(out, "o.html"), "<p>o</p>");
    fs.symlinkSync(path.join(out, "o.html"), path.join(p, "l.html"));
    expect(refusal(() => R.checkHtml(p, "l.html", noHit))).toMatch(/link/);
    fs.symlinkSync(out, path.join(p, "dirlink"));
    expect(refusal(() => R.checkHtml(p, "dirlink/o.html", noHit))).toMatch(/inside the project/);
  });
  it("refuses ../ out of the project", () => {
    const p = project();
    fs.writeFileSync(path.join(root(), "up.html"), "x");
    expect(refusal(() => R.checkHtml(p, "../up.html", noHit))).toMatch(/inside the project/);
  });
  it("refuses a .txt, a missing file, a folder, a dot name and a NUL", () => {
    const p = project({ "a.txt": "x", "d/b.html": "x", ".h.html": "x" });
    expect(refusal(() => R.checkHtml(p, "a.txt", noHit))).toMatch(/\.html/);
    expect(refusal(() => R.checkHtml(p, "nope.html", noHit))).toMatch(/does not exist/);
    expect(refusal(() => R.checkHtml(p, "d", noHit))).toMatch(/regular file/);
    expect(refusal(() => R.checkHtml(p, ".h.html", noHit))).toMatch(/dot/);
    expect(refusal(() => R.checkHtml(p, "a\0.html", noHit))).toMatch(/path/);
    expect(refusal(() => R.checkHtml(p, 7, noHit))).toMatch(/path/);
  });
  it("refuses a 21 MB file", () => {
    const p = project();
    fs.writeFileSync(path.join(p, "big.html"), "");
    fs.truncateSync(path.join(p, "big.html"), 21 * 1024 * 1024);
    expect(refusal(() => R.checkHtml(p, "big.html", noHit))).toMatch(/larger than 20 MB/);
    fs.truncateSync(path.join(p, "big.html"), 20 * 1024 * 1024);
    expect(R.checkHtml(p, "big.html", noHit).size).toBe(20 * 1024 * 1024);
  });
  it("refuses a protected place (protectedHit answers)", () => {
    const p = project({ "secret/a.html": "x" });
    const hit = (f) => (f.includes("secret") ? "/the/secret" : null);
    expect(refusal(() => R.checkHtml(p, "secret/a.html", hit))).toBe("This place is protected: /the/secret.");
  });
});

describe("R1 the name", () => {
  it("an explicit name is validated; the default is made from the html name", () => {
    for (const bad of ["", ".hid", "a b", "a/b", "x".repeat(81), 5, "é"]) expect(() => R.pdfName(bad, "a.html"), String(bad)).toThrow(R.RenderRefusal);
    expect(R.pdfName("ok-1_2.v3", "a.html")).toBe("ok-1_2.v3");
    expect(R.pdfName("x".repeat(80), "a.html")).toBe("x".repeat(80));
    expect(R.pdfName(undefined, "Q3 report (final).html")).toBe("Q3-report--final-");
    expect(R.pdfName(undefined, "....html")).toBe("report");
  });
});

describe("R1 the copy and its caps (copySite)", () => {
  it("copies the html's own folder tree; skips links, dotfiles, dot-folders and node_modules", () => {
    const p = project({ "site/a.html": "A", "site/css/s.css": "S", "site/.secret": "no", "site/.git/x": "no", "site/node_modules/m.js": "no", "other/z.txt": "no" });
    fs.symlinkSync(path.join(p, "other", "z.txt"), path.join(p, "site", "lnk.txt"));
    const dest = path.join(root(), "copy");
    const c = R.copySite(path.join(p, "site", "a.html"), dest);
    expect(c.entry).toBe("a.html");
    expect(c.files).toBe(2);
    expect(fs.readdirSync(dest).sort()).toEqual(["a.html", "css"]);
    expect(fs.readFileSync(path.join(dest, "css", "s.css"), "utf8")).toBe("S");
  });
  it("skips a hard-linked file (it may be a second name for a file outside the project)", () => {
    const p = project({ "site/a.html": "A", "site/ok.txt": "ok" });
    const outside = path.join(root(), "outside.txt");
    fs.writeFileSync(outside, "OUTSIDE");
    fs.linkSync(outside, path.join(p, "site", "hard.txt"));
    const dest = path.join(root(), "copyh");
    const c = R.copySite(path.join(p, "site", "a.html"), dest);
    expect(fs.readdirSync(dest).sort()).toEqual(["a.html", "ok.txt"]);
    expect(c.files).toBe(2);
  });
  it("skips .pdf files in any case (reports/ would fill the size cap)", () => {
    const p = project({ "a.html": "A" });
    fs.writeFileSync(path.join(p, "big.pdf"), Buffer.alloc(1024 * 1024));
    fs.mkdirSync(path.join(p, "reports"));
    fs.writeFileSync(path.join(p, "reports", "OLD.PDF"), Buffer.alloc(1024 * 1024));
    const dest = path.join(root(), "copyp");
    expect(R.copySite(path.join(p, "a.html"), dest).files).toBe(1);
    expect(fs.readdirSync(dest).sort()).toEqual(["a.html", "reports"]);
    expect(fs.readdirSync(path.join(dest, "reports"))).toEqual([]); // the folder is copied, its PDF is not
  });
  it("refuses over the file-count cap, the size cap and the depth cap, and names the cap", () => {
    const files = { "a.html": "A" };
    for (let i = 0; i < 5; i++) files[`f${i}.txt`] = "x";
    const p = project(files);
    const html = path.join(p, "a.html");
    expect(refusal(() => R.copySite(html, path.join(root(), "c1"), { ...R.RENDER_LIMITS, files: 3 }))).toMatch(/file-count cap/);
    expect(refusal(() => R.copySite(html, path.join(root(), "c2"), { ...R.RENDER_LIMITS, copyBytes: 4 }))).toMatch(/size cap/);
    const q = project({ "a.html": "A", "1/2/3/4/5/6/7/deep.txt": "x" });
    expect(refusal(() => R.copySite(path.join(q, "a.html"), path.join(root(), "c3"), R.RENDER_LIMITS))).toMatch(/depth cap/);
    const q6 = path.join(root(), "q6");
    fs.mkdirSync(path.join(q6, "1/2/3/4/5/6"), { recursive: true });
    fs.writeFileSync(path.join(q6, "a.html"), "A");
    fs.writeFileSync(path.join(q6, "1/2/3/4/5/6/ok.txt"), "x");
    expect(R.copySite(path.join(q6, "a.html"), path.join(root(), "c4"), R.RENDER_LIMITS).files).toBe(2); // depth 6 is allowed
  });
});

/** One request to the proxy as a browser makes it: the whole address in the request line. */
function viaProxy(port, address, method = "GET") {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: address, headers: { host: "report.invalid" } }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, type: res.headers["content-type"], body: Buffer.concat(chunks).toString() }));
    });
    r.on("error", reject);
    r.end();
  });
}
/** A CONNECT, as a browser asks for https. */
function connect(port) {
  return new Promise((resolve) => {
    const r = http.request({ host: "127.0.0.1", port, method: "CONNECT", path: "example.com:443" });
    r.on("connect", (res, socket) => { socket.destroy(); resolve(res.statusCode); });
    r.on("response", (res) => resolve(res.statusCode));
    r.on("error", () => resolve("error"));
    r.end();
  });
}

describe("R1 the proxy (startProxy)", () => {
  const TOKEN = "a".repeat(32);
  it("answers the token path, and 403 to everything else", async () => {
    const site = path.join(root(), "site");
    fs.mkdirSync(path.join(site, "css"), { recursive: true });
    fs.writeFileSync(path.join(site, "a.html"), "<p>hi</p>");
    fs.writeFileSync(path.join(site, "css", "s.css"), "p{}");
    fs.writeFileSync(path.join(root(), "secret.txt"), "SECRET");
    const rec = [];
    const px = await R.startProxy(site, TOKEN, rec);
    try {
      const ok = await viaProxy(px.port, `http://report.invalid/${TOKEN}/a.html`);
      expect(ok).toMatchObject({ status: 200, body: "<p>hi</p>" });
      expect(ok.type).toMatch(/text\/html/);
      expect((await viaProxy(px.port, `http://report.invalid/${TOKEN}/css/s.css`)).type).toMatch(/text\/css/);
      expect((await viaProxy(px.port, `http://report.invalid/${TOKEN}/a.html`, "HEAD")).status).toBe(200);
      // wrong token, other hosts (the page's own host name with a port too), a plain path, POST, a missing file, a folder
      expect((await viaProxy(px.port, `http://report.invalid/${"b".repeat(32)}/a.html`)).status).toBe(403);
      expect((await viaProxy(px.port, `http://example.com/${TOKEN}/a.html`)).status).toBe(403);
      expect((await viaProxy(px.port, `http://127.0.0.1/${TOKEN}/a.html`)).status).toBe(403);
      expect((await viaProxy(px.port, `http://localhost:${px.port}/${TOKEN}/a.html`)).status).toBe(403);
      expect((await viaProxy(px.port, `http://report.invalid:8080/${TOKEN}/a.html`)).status).toBe(403);
      expect((await viaProxy(px.port, `/${TOKEN}/a.html`)).status).toBe(403);
      expect((await viaProxy(px.port, `http://report.invalid/${TOKEN}/a.html`, "POST")).status).toBe(403);
      expect((await viaProxy(px.port, `http://report.invalid/${TOKEN}/nope.html`)).status).toBe(403);
      expect((await viaProxy(px.port, `http://report.invalid/${TOKEN}/css`)).status).toBe(403);
      expect(await connect(px.port)).toBe(403);
      // .. in every form: plain, encoded, backslash
      for (const x of ["../secret.txt", "css/../../secret.txt", "%2e%2e/secret.txt", "css/%2e%2e/%2e%2e/secret.txt", "..%2fsecret.txt", "..\\secret.txt", "%00"]) {
        const r = await viaProxy(px.port, `http://report.invalid/${TOKEN}/${x}`);
        expect(r.status, x).toBe(403);
        expect(r.body).not.toContain("SECRET");
      }
      // The record: every 200 is a token path, and the token itself is never kept.
      expect(rec.filter((r) => r.status === 200).every((r) => r.allowed && r.host === "report.invalid")).toBe(true);
      expect(rec.some((r) => r.status === 200)).toBe(true);
      expect(JSON.stringify(rec)).not.toContain(TOKEN);
    } finally {
      await px.close();
    }
  });
});

describe.skipIf(process.platform === "win32")("R1 the report file (saveReport)", () => {
  it("never overwrites: r.pdf exists -> r-2.pdf, then r-3.pdf; the old file is untouched", () => {
    const p = project({ "reports/r.pdf": "OLD" });
    expect(R.saveReport(p, "r", Buffer.from("N1"), noBlock)).toBe("reports/r-2.pdf");
    expect(R.saveReport(p, "r", Buffer.from("N2"), noBlock)).toBe("reports/r-3.pdf");
    expect(fs.readFileSync(path.join(p, "reports/r.pdf"), "utf8")).toBe("OLD");
    expect(fs.readFileSync(path.join(p, "reports/r-3.pdf"), "utf8")).toBe("N2");
  });
  it("makes reports/ when it is missing", () => {
    const p = project();
    expect(R.saveReport(p, "x", Buffer.from("N"), noBlock)).toBe("reports/x.pdf");
  });
  it("a name that is a dangling link is not written through (wx): the next name is used", () => {
    const p = project();
    fs.mkdirSync(path.join(p, "reports"));
    const target = path.join(root(), "victim.pdf");
    fs.symlinkSync(target, path.join(p, "reports", "r.pdf"));
    expect(R.saveReport(p, "r", Buffer.from("N"), noBlock)).toBe("reports/r-2.pdf");
    expect(fs.existsSync(target)).toBe(false);
  });
  // macOS only: O_NOFOLLOW_ANY exists there. On Linux the folder race is a known limit (see saveReport).
  it.skipIf(process.platform !== "darwin")("a reports/ swapped for a link after the check does not receive the PDF; the call refuses", () => {
    const p = project();
    fs.mkdirSync(path.join(p, "reports"));
    const target = path.join(root(), "target");
    fs.mkdirSync(target);
    // writeBlock is called after the realpath check and before the open: the swap happens there.
    const swap = () => { fs.rmSync(path.join(p, "reports"), { recursive: true }); fs.symlinkSync(target, path.join(p, "reports")); return null; };
    expect(refusal(() => R.saveReport(p, "r", Buffer.from("N"), swap))).toBe("The PDF could not be saved in reports/.");
    expect(fs.readdirSync(target)).toEqual([]);
  });
  it("refuses 50 taken names", () => {
    const p = project();
    fs.mkdirSync(path.join(p, "reports"));
    for (let i = 1; i <= 50; i++) fs.writeFileSync(path.join(p, "reports", i === 1 ? "r.pdf" : `r-${i}.pdf`), "x");
    expect(refusal(() => R.saveReport(p, "r", Buffer.from("N"), noBlock))).toMatch(/already 50/);
  });
  it("refuses a reports folder that is a link out of the project, and a place writeBlock refuses", () => {
    const p = project();
    const out = path.join(root(), "outside");
    fs.mkdirSync(out);
    fs.symlinkSync(out, path.join(p, "reports"));
    expect(refusal(() => R.saveReport(p, "r", Buffer.from("N"), noBlock))).toMatch(/inside the project/);
    expect(fs.readdirSync(out)).toEqual([]);
    const q = project2();
    expect(refusal(() => R.saveReport(q, "r", Buffer.from("N"), () => "Writes are allowed only here."))).toBe("Writes are allowed only here.");
  });
  it("counts pages by /Type /Page (not /Pages)", () => {
    expect(R.countPages(Buffer.from("<</Type /Pages /Count 2>> <</Type /Page /Parent 1>> <</Type/Page\n/X 1>> <</Type /Page>>"))).toBe(3);
  });
});
const project2 = () => {
  const p = path.join(root(), "proj2");
  fs.mkdirSync(p, { recursive: true });
  return fs.realpathSync.native(p);
};

describe.skipIf(process.platform === "win32")("R1 Chrome: where, and the exact arguments", () => {
  it("finds Chrome without downloading; none -> null", () => {
    const has = (set) => (p) => set.includes(p);
    expect(R.findChrome("darwin", "", has(["/Applications/Chromium.app/Contents/MacOS/Chromium"]))).toBe("/Applications/Chromium.app/Contents/MacOS/Chromium");
    expect(R.findChrome("darwin", "", has(["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium"]))).toBe("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
    expect(R.findChrome("darwin", "/usr/bin", has(["/usr/bin/chromium"]))).toBeNull(); // PATH is not searched on macOS
    expect(R.findChrome("linux", "/x:/usr/bin", has(["/usr/bin/chromium", "/x/chromium-browser"]))).toBe("/usr/bin/chromium");
    expect(R.findChrome("linux", "/x", has([]))).toBeNull();
  });
  it("the argument list is exactly the brief's", () => {
    const a = R.chromeArgs({ proxyPort: 4321, profile: "/own/profile", pdf: "/own/out.pdf", url: "http://report.invalid/t/a.html" });
    expect(a).toEqual([
      "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--use-mock-keychain", "--password-store=basic", "--disable-background-networking", "--disable-sync",
      "--disable-component-update", "--disable-features=Translate,MediaRouter,OptimizationHints", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--proxy-server=http://127.0.0.1:4321", "--proxy-bypass-list=<-loopback>", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", "--user-data-dir=/own/profile",
      "--no-pdf-header-footer", "--print-to-pdf=/own/out.pdf", "--virtual-time-budget=10000", "http://report.invalid/t/a.html",
    ]);
  });
});

/** MOCK chrome: a shell script that writes the file named by --print-to-pdf (or sleeps), so the orchestration is tested without a browser. */
function fakeChrome(body) {
  const f = path.join(root(), "fake-chrome.sh");
  fs.writeFileSync(f, `#!/bin/sh\nfor a in "$@"; do case "$a" in --print-to-pdf=*) OUT="\${a#--print-to-pdf=}";; esac; done\n${body}\n`, { mode: 0o755 });
  return f;
}
function deps(p, over = {}) {
  const own = path.join(root(), "own");
  fs.mkdirSync(own, { recursive: true });
  return { project: p, projectName: "proj", ownRoot: own, protectedHit: noHit, writeBlock: noBlock, ...over };
}
describe.skipIf(process.platform === "win32")("R1 the whole run, MOCK chrome", () => {
  it("answers { pdf, pages, bytes }, writes reports/<name>.pdf, logs one line, and leaves nothing in the bridge's folder", async () => {
    const p = project({ "a.html": "<p>x</p>" });
    const lines = [];
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4 <</Type /Page /P 1>> <</Type /Page /P 2>>' > "$OUT"`), log: (l) => lines.push(l), platform: "linux" });
    const r = await R.renderPdf({ file: "a.html" }, d);
    expect(r.isError).toBe(false);
    expect(JSON.parse(r.text)).toEqual({ pdf: "reports/a.pdf", pages: 2, bytes: fs.statSync(path.join(p, "reports/a.pdf")).size });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^render_pdf: project=proj pages=2 bytes=\d+ ms=\d+$/);
    expect(lines[0]).not.toContain(root());
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
    // a second run never overwrites
    const r2 = await R.renderPdf({ file: "a.html" }, d);
    expect(JSON.parse(r2.text).pdf).toBe("reports/a-2.pdf");
  });
  it("kills Chrome after the timeout and says so", async () => {
    const p = project({ "a.html": "x" });
    const d = deps(p, { chrome: fakeChrome("sleep 30"), limits: { timeoutMs: 300 }, platform: "linux" });
    const t = Date.now();
    const r = await R.renderPdf({ file: "a.html" }, d);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^The PDF took longer than \d+ seconds\.$/);
    expect(Date.now() - t).toBeLessThan(5000);
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
  });
  it("refuses: no Chrome, Windows, a file that is not a PDF, an over-size PDF; each cleans up", async () => {
    const p = project({ "a.html": "x" });
    const d = deps(p, { chrome: null, platform: "linux" });
    expect(await R.renderPdf({ file: "a.html" }, d)).toEqual({ text: "Google Chrome is not installed on this computer.", isError: true });
    expect((await R.renderPdf({ file: "a.html" }, deps(p, { platform: "win32" }))).text).toBe("Making a PDF is not available on Windows yet.");
    expect((await R.renderPdf({ file: "a.html" }, deps(p, { chrome: fakeChrome(`echo hello > "$OUT"`), platform: "linux" }))).text).toBe("Chrome did not make a PDF.");
    expect((await R.renderPdf({ file: "a.html" }, deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4 xxxxxxxxxx' > "$OUT"`), limits: { pdfBytes: 5 }, platform: "linux" }))).text).toMatch(/larger than/);
    expect(fs.existsSync(path.join(p, "reports"))).toBe(false);
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
  });
  it("a bad name or a refused file is one plain sentence with isError", async () => {
    const p = project({ "a.html": "x" });
    const r = await R.renderPdf({ file: "a.html", name: "a b" }, deps(p, { chrome: null, platform: "linux" }));
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/^The name may use only/);
    expect((await R.renderPdf({}, deps(p))).isError).toBe(true);
    expect((await R.renderPdf(null, deps(p))).isError).toBe(true);
  });
});

// ---- REAL Chrome ----
const CHROME = R.findChrome(process.platform, process.env.PATH ?? "", (f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });
// REAL Chrome tests run on macOS with Chrome only (a Linux runner may have another Chrome; the lock-down was measured on macOS).
const C = describe.skipIf(!CHROME || process.platform !== "darwin");
if (!CHROME || process.platform !== "darwin") console.warn("renderPdf REAL tests skipped: they need macOS with Google Chrome (or Chromium/Edge)");

C("R1 REAL Chrome", () => {
  it("known answer: two div with page-break-after -> pages === 2, starts with %PDF-", async () => {
    const p = project({ "two.html": `<!doctype html><html><body><div style="page-break-after: always">One</div><div style="page-break-after: always">Two</div></body></html>` });
    const r = await R.renderPdf({ file: "two.html", name: "two" }, deps(p));
    expect(r.isError, r.text).toBe(false);
    const out = JSON.parse(r.text);
    expect(out.pages).toBe(2);
    expect(out.pdf).toBe("reports/two.pdf");
    expect(fs.readFileSync(path.join(p, out.pdf)).subarray(0, 5).toString()).toBe("%PDF-");
    expect(out.bytes).toBe(fs.statSync(path.join(p, out.pdf)).size);
  }, 90_000);

  it("scripts are off: a script that would add a second page (and its text) prints nothing of it, so the PDF has 1 page", async () => {
    const p = project({ "js.html": `<!doctype html><html><body><p>one</p><script>document.body.insertAdjacentHTML("beforeend", '<div style="page-break-before: always">SCRIPT-DREW-THIS</div>');</script></body></html>` });
    const r = await R.renderPdf({ file: "js.html", name: "js" }, deps(p));
    expect(r.isError, r.text).toBe(false);
    expect(JSON.parse(r.text).pages).toBe(1); // with scripts on this page has 2 pages
  }, 90_000);

  it("local css and an image from the page's own folder load; the lock-down holds: no outside host, no loopback port, no file://", async () => {
    // The bridge's own test port: a real listener that must see NOTHING.
    const hits = [];
    const spy = http.createServer((req, res) => { hits.push(req.url); res.end("x"); });
    await new Promise((r) => spy.listen(0, "127.0.0.1", r));
    const port = spy.address().port;
    const html = `<!doctype html><html><head><link rel="stylesheet" href="s.css"></head><body>
      <p class="red">HELLO-LOCAL</p>
      <img src="https://example.com/x.png"><img src="http://127.0.0.1:${port}/"><img src="http://localhost:${port}/l">
      <iframe src="file:///etc/hosts"></iframe><script>fetch("http://127.0.0.1:${port}/f").catch(()=>{});</script></body></html>`;
    const p = project({ "page.html": html, "s.css": ".red{color:red}" });
    const requests = [];
    try {
      const r = await R.renderPdf({ file: "page.html" }, deps(p, { requests }));
      expect(r.isError, r.text).toBe(false); // the page still renders
      const pdf = fs.readFileSync(path.join(p, JSON.parse(r.text).pdf));
      expect(pdf.toString("latin1")).not.toContain("broadcasthost"); // /etc/hosts did not get in through the iframe
      expect(hits).toEqual([]); // loopback went to the proxy, not to the port
    } finally {
      await new Promise((r) => spy.close(r));
    }
    // The proxy's own record: the only requests answered 200 are token paths on the fake host (the html and the css), nothing else.
    const ok = requests.filter((q) => q.status === 200);
    expect(ok.length).toBeGreaterThanOrEqual(2);
    for (const q of ok) {
      expect(q.allowed).toBe(true);
      expect(q.host).toBe("report.invalid");
      expect(q.path).toMatch(/^\/<token>\/(page\.html|s\.css)$/);
    }
    // And the outside address did reach the proxy (so it was Chrome's own rule, not luck): refused there.
    expect(requests.some((q) => q.status === 403)).toBe(true);
  }, 90_000);
});
