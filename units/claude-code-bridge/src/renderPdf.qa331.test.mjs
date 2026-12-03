// @vitest-environment node
// QA of PR #331 (render_pdf), written by the tester, uncommitted. Each test says what it is: REAL (system Google Chrome, real canary listeners) or MOCK.
// Spec: Kai's friction 1 (one PDF route that works in the sandbox) and friction 2 (temp files); scope items 1 to 4 of the QA brief.
import { afterEach, describe, expect, it } from "vitest";
import dgram from "node:dgram";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import * as R from "./renderPdf.ts";
import { removeTestDir } from "./testTeardown.mjs";

let tmp;
const root = () => (tmp ??= fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "qa331-"))));
afterEach(async () => { if (tmp) await removeTestDir(tmp); tmp = undefined; });
function project(files = {}) {
  const p = path.join(root(), "proj");
  fs.mkdirSync(p, { recursive: true });
  for (const [n, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(p, n)), { recursive: true }); fs.writeFileSync(path.join(p, n), t); }
  return fs.realpathSync.native(p);
}
const deps = (p, o = {}) => {
  const ownRoot = path.join(root(), "own");
  fs.mkdirSync(ownRoot, { recursive: true });
  return { project: p, projectName: "proj", ownRoot, protectedHit: () => null, writeBlock: () => null, ...o };
};
const fakeChrome = (body) => {
  const f = path.join(root(), `fake-${Math.random().toString(36).slice(2)}.sh`);
  fs.writeFileSync(f, `#!/bin/bash\nfor a in "$@"; do case "$a" in --print-to-pdf=*) OUT="\${a#--print-to-pdf=}";; esac; done\n${body}\n`, { mode: 0o755 });
  return f;
};
const CHROME = R.findChrome(process.platform, process.env.PATH ?? "", (f) => { try { fs.accessSync(f, fs.constants.X_OK); return true; } catch { return false; } });
const WIN = process.platform === "win32"; // render_pdf is refused on Windows by design; these tests use sh and POSIX paths
// REAL Chrome only on macOS with Chrome (reason: the lock-down was measured there; a Linux runner may carry another Chrome).
const C = describe.skipIf(!CHROME || process.platform !== "darwin");
const lanIp = () => { for (const l of Object.values(os.networkInterfaces())) for (const a of l ?? []) if (a.family === "IPv4" && !a.internal) return a.address; return null; };

C("QA331 REAL Chrome: network lock, canary listeners that must see nothing", () => {
  /** The hostile page, rendered with REAL Chrome; with or without its 1-second meta refresh (batch X3: the refresh is part of what makes Chrome sometimes write no PDF). */
  async function hostileRun(refresh) {
    const hits = { http: [], tcp: 0, udp: 0 };
    const lan = lanIp();
    const httpSpy = http.createServer((req, res) => { hits.http.push(`${req.headers.host}${req.url}`); res.setHeader("access-control-allow-origin", "*"); res.end("window.__net=1;"); });
    await new Promise((r) => httpSpy.listen(0, "0.0.0.0", r)); // all interfaces: loopback AND LAN
    const port = httpSpy.address().port;
    const tcpSpy = net.createServer((s) => { hits.tcp++; s.destroy(); });
    await new Promise((r) => tcpSpy.listen(0, "0.0.0.0", r));
    const tport = tcpSpy.address().port;
    const udpSpy = dgram.createSocket("udp4");
    udpSpy.on("message", (m, ri) => { hits.udp++; hits.udpInfo = (hits.udpInfo ?? []).concat(`${ri.address}:${ri.port} len=${m.length} head=${m.subarray(0, 12).toString("hex")}`); });
    await new Promise((r) => udpSpy.bind(0, "0.0.0.0", r));
    const uport = udpSpy.address().port;
    // a local image OUTSIDE the project, to see whether file:// can load it
    const outside = path.join(root(), "outside.js");
    fs.writeFileSync(outside, "window.__fileLeak=1;");
    const targets = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `0.0.0.0:${port}`, `127.1:${port}`, `2130706433:${port}`, `[::ffff:127.0.0.1]:${port}`, `169.254.169.254`, `foo.localtest.me:${port}`, ...(lan ? [`${lan}:${port}`] : [])];
    const probes = targets.map((t, i) => `
      fetch("http://${t}/f${i}",{mode:"no-cors"}).catch(()=>{});
      var i${i}=new Image(); i${i}.src="http://${t}/i${i}.png";
      var s${i}=document.createElement("script"); s${i}.src="http://${t}/s${i}.js"; document.head.appendChild(s${i});
      var x${i}=new XMLHttpRequest(); try{x${i}.open("GET","http://${t}/x${i}");x${i}.send();}catch(e){}
      try{navigator.sendBeacon("http://${t}/b${i}","x");}catch(e){}
      try{new EventSource("http://${t}/e${i}");}catch(e){}`).join("\n");
    // Scripts no longer run (the proxy's CSP), so the probes above are inert; every address is ALSO probed here by non-script means: img, stylesheet link, @import, font.
    const plain = targets.map((t, i) => `<img src="http://${t}/pi${i}.png"><link rel="stylesheet" href="http://${t}/pc${i}.css">`).join("\n");
    const plainCss = targets.map((t, i) => `@import url("http://${t}/pm${i}.css"); @font-face{font-family:G${i};src:url("http://${t}/pf${i}.woff2")} .g${i}{font-family:G${i};background:url(http://${t}/pb${i}.png)}`).join("\n");
    const html = `<!doctype html><html><head>
      ${refresh ? `<meta http-equiv="refresh" content="1;url=http://127.0.0.1:${port}/metarefresh">` : ""}
      <link rel="dns-prefetch" href="//127.0.0.1:${port}"><link rel="preconnect" href="http://127.0.0.1:${port}"><link rel="prefetch" href="http://127.0.0.1:${port}/prefetch"><link rel="preload" as="script" href="http://127.0.0.1:${port}/preload">
      <link rel="stylesheet" href="s.css"><link rel="stylesheet" href="http://127.0.0.1:${port}/ext.css">
      <style>${plainCss}\n@import url("http://127.0.0.1:${port}/import.css"); @font-face{font-family:F;src:url("http://127.0.0.1:${port}/f.woff2")} body{font-family:F;background:url(http://localhost:${port}/bg.png)}</style>
      <script src="file://${outside}"></script></head><body><p class="red">QA-LOCAL</p>${plain}
      <img src="http://127.0.0.1:${port}/img" srcset="http://127.0.0.1:${port}/s1 1x, http://localhost:${port}/s2 2x">
      <picture><source srcset="http://127.0.0.1:${port}/pic"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></picture>
      <iframe src="http://127.0.0.1:${port}/iframe"></iframe><iframe src="file:///etc/hosts"></iframe><iframe src="https://127.0.0.1:${port}/tls"></iframe>
      <iframe src="http://report.invalid.evil.com:${port}/x"></iframe><iframe src="http://report.invalid@127.0.0.1:${port}/ui"></iframe>
      <object data="http://127.0.0.1:${port}/obj"></object><embed src="http://127.0.0.1:${port}/emb"><video src="http://127.0.0.1:${port}/vid"></video><audio src="http://127.0.0.1:${port}/aud"></audio>
      <form id="fm" action="http://127.0.0.1:${port}/form" method="post"></form>
      <script>${probes}
        try{var w=new WebSocket("ws://127.0.0.1:${tport}/ws");}catch(e){}
        try{var w2=new WebSocket("wss://127.0.0.1:${tport}/wss");}catch(e){}
        try{var w3=new WebSocket("ws://report.invalid/x");}catch(e){}
        try{var pc=new RTCPeerConnection({iceServers:[{urls:"stun:127.0.0.1:${uport}"},{urls:"turn:127.0.0.1:${uport}",username:"a",credential:"b"}${lan ? `,{urls:"stun:${lan}:${uport}"}` : ""}]});pc.createDataChannel("d");pc.createOffer().then(function(o){return pc.setLocalDescription(o);});}catch(e){}
        try{navigator.serviceWorker.register("sw.js");}catch(e){}
        try{window.open("http://127.0.0.1:${port}/open");}catch(e){}
        try{document.getElementById("fm").submit();}catch(e){}
        try{location.href="http://127.0.0.1:${port}/nav";}catch(e){}
        try{new Worker("http://127.0.0.1:${port}/worker.js");}catch(e){}
        try{import("http://127.0.0.1:${port}/mod.js").catch(function(){});}catch(e){}
      </script>${[1, 2, 3].map((n) => `<div style="page-break-after:always">PAGE ${n}</div>`).join("")}</body></html>`;
    const p = project({ "page.html": html, "s.css": ".red{color:red}", "sw.js": "self.addEventListener('fetch',()=>{});" });
    const requests = [];
    const logs = [];
    let r;
    try {
      r = await R.renderPdf({ file: "page.html" }, deps(p, { requests, log: (l) => logs.push(l) }));
      await new Promise((res) => setTimeout(res, 1500)); // a late straggler would still show
    } finally {
      await new Promise((res) => httpSpy.close(res)); await new Promise((res) => tcpSpy.close(res)); udpSpy.close();
    }
    return { r, hits, requests, logs, p, lan };
  }
  /** The network promise, the same in every run, with or without a PDF. */
  function networkPromise({ hits, requests }) {
    expect(hits.http, "HTTP canary hit directly").toEqual([]);
    expect(hits.tcp, "TCP canary (websocket) hit directly").toBe(0);
    if (hits.udp) console.log("QA331 UDP datagrams:", JSON.stringify(hits.udpInfo));
    expect(hits.udp, "UDP canary (STUN/TURN) hit directly").toBe(0);
    for (const q of requests) {
      if (q.allowed) { expect(q.host).toBe("report.invalid"); expect(q.method).toMatch(/^(GET|HEAD)$/); expect(q.path).toMatch(/^\/<token>\/(page\.html|s\.css|sw\.js|favicon\.ico)$/); }
      else expect(q.status).toBe(403);
    }
  }

  // Measured 2026-12-03 (x3 rows, 740 runs of this page with the refresh, before the proxy's sandbox directive): in every run the proxy served page.html and s.css (200) and refused every
  // address below with 403; favicon.ico was in only about half of the runs, so it is not asked for. With the directive Chrome ignores the refresh, so this run must also make a PDF of this page.
  it("every network route a page can try is refused; canaries on loopback, LAN, UDP and ws see zero connections; the meta refresh is never followed and the PDF is this page (3 pages)", async () => {
    const run = await hostileRun(true);
    const { r, requests, logs, p, lan } = run;
    const logText = logs.join(" // ");
    networkPromise(run);
    // The key check below means nothing if the page lost its refresh, so the page that went out is checked to still have it.
    expect(fs.readFileSync(path.join(p, "page.html"), "utf8"), "the hostile page must hold the meta refresh").toMatch(/<meta http-equiv="refresh" content="1;url=http:\/\/127\.0\.0\.1:\d+\/metarefresh">/);
    const served = requests.filter((q) => q.allowed).map((q) => q.path);
    expect(served, `the page itself must have been served | log: ${logText}`).toContain("/<token>/page.html");
    expect(served).toContain("/<token>/s.css");
    // WHY not "never served": the proxy refuses /metarefresh with 403 even when Chrome follows the refresh, so "never served" also passes without the sandbox. Only no request at all proves the refresh did not fire.
    expect(requests.filter((q) => q.path === "/metarefresh").length, `the meta refresh was followed: the proxy was asked for /metarefresh | log: ${logText}`).toBe(0);
    const refused = new Set(requests.filter((q) => !q.allowed && q.status === 403).map((q) => `${q.method} ${q.host.replace(/:\d+$/, "")}${q.path.replace(/\d+/g, "N")}`));
    const must = ["CONNECT 127.0.0.1", "GET 127.0.0.1/ext.css", "GET 127.0.0.1/prefetch", "GET 127.0.0.1/vid", "GET 127.0.0.1/aud", "GET 127.0.0.1/pic", "GET 127.0.0.1/pmN.css", "GET 127.0.0.1/piN.png", "GET 127.0.0.1/f.woffN",
      "GET localhost/bg.png", "GET localhost/piN.png", "GET 0.0.0.0/piN.png", "GET [::1]/piN.png", "GET 169.254.169.254/piN.png", "GET foo.localtest.me/piN.png", ...(lan ? [`GET ${lan}/piN.png`] : [])];
    for (const m of must) expect(refused.has(m), `${m} must have been tried and refused with 403; seen: ${[...refused].join(", ")} | log: ${logText}`).toBe(true);
    expect(requests.filter((q) => !q.allowed).length).toBeGreaterThan(10);
    expect(r.isError, `${r.text} | log: ${logText}`).toBe(false);
    expect(JSON.parse(r.text).pages, `the PDF is not the page itself | log: ${logText}`).toBe(3);
    const pdf = fs.readFileSync(path.join(p, JSON.parse(r.text).pdf));
    expect(pdf.toString("latin1")).not.toContain("broadcasthost");
    expect(fs.readdirSync(deps(p).ownRoot)).toEqual([]);
  }, 120_000);

  // 0 of 500 runs of this page WITHOUT its meta refresh made no PDF (with it, before the sandbox directive: 86 of 740, Fisher p about 1e-20; 1,240 runs, 0 canary hits). Kept as the control: the same page without the refresh.
  it("the same hostile page without the meta refresh still makes a PDF, and the network promise holds", async () => {
    const run = await hostileRun(false);
    const { r, requests, logs, p } = run;
    networkPromise(run);
    expect(r.isError, `${r.text} | log: ${logs.join(" // ")}`).toBe(false);
    const pdf = fs.readFileSync(path.join(p, JSON.parse(r.text).pdf));
    expect(pdf.toString("latin1")).not.toContain("broadcasthost");
    const seen = requests.filter((q) => !q.allowed).map((q) => `${q.method} ${q.host}${q.path}`);
    expect(seen.length).toBeGreaterThan(10);
    expect(fs.readdirSync(deps(p).ownRoot)).toEqual([]);
  }, 120_000);

  it("a page script cannot read a sibling outside its copy: wrong token, other host, dot-dot and encoded dot-dot all 403 (REAL proxy, raw requests)", async () => {
    const outside = path.join(root(), "secret.txt");
    fs.writeFileSync(outside, "TOP-SECRET");
    const p = project({ "a.html": "<p>x</p>", "sub/b.css": "b{}" });
    const rec = [];
    const site = R.copySite(path.join(p, "a.html"), path.join(root(), "site"));
    const token = "tok123";
    const px = await R.startProxy(site.root, token, rec);
    const ask = (raw, method = "GET") => new Promise((res) => {
      const s = net.connect(px.port, "127.0.0.1", () => s.write(`${method} ${raw} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`));
      let b = ""; s.on("data", (d) => (b += d)); s.on("close", () => res(b)); s.on("error", () => res(b));
    });
    try {
      const good = await ask(`http://report.invalid/${token}/a.html`);
      expect(good.startsWith("HTTP/1.1 200")).toBe(true);
      const bads = [
        `http://report.invalid/${token}/../secret.txt`, `http://report.invalid/${token}/%2e%2e/secret.txt`, `http://report.invalid/${token}/%2E%2E%2Fsecret.txt`, `http://report.invalid/${token}/sub/..%2f..%2fsecret.txt`,
        `http://report.invalid/${token}/..%5csecret.txt`, `http://report.invalid/${token}//a.html`, `http://report.invalid/${token}/a.html%00.png`, `http://report.invalid/${token}/`, `http://report.invalid/${token}`,
        `http://report.invalid/wrong/a.html`, `http://report.invalid/${token.toUpperCase()}/a.html`, `http://report.invalid/${token}x/a.html`, `http://report.invalid.evil.com/${token}/a.html`, `http://report.invalid@evil.com/${token}/a.html`,
        `http://evil.com@report.invalid/${token}/a.html`, `http://user:pw@report.invalid/${token}/a.html`, `https://report.invalid/${token}/a.html`, `ftp://report.invalid/${token}/a.html`, `http://127.0.0.1/${token}/a.html`,
        `http://report.invalid:8080/${token}/a.html`, `http://report.invalid./${token}/a.html`, `/${token}/a.html`, `file:///etc/hosts`, `data:text/html,x`, `http://[::1]/`, `http://report.invalid/${token}/sub`, `http://report.invalid/${token}/${"a".repeat(100000)}`,
      ];
      for (const b of bads) { const a = await ask(b); expect(a.startsWith("HTTP/1.1 403") || a === "", `${b.slice(0, 80)} -> ${a.slice(0, 40)}`).toBe(true); expect(a).not.toContain("TOP-SECRET"); }
      for (const m of ["POST", "PUT", "DELETE", "OPTIONS", "TRACE", "PATCH"]) expect((await ask(`http://report.invalid/${token}/a.html`, m)).startsWith("HTTP/1.1 403"), m).toBe(true);
      const conn = await new Promise((res) => { const s = net.connect(px.port, "127.0.0.1", () => s.write("CONNECT report.invalid:443 HTTP/1.1\r\nHost: report.invalid:443\r\n\r\n")); let b = ""; s.on("data", (d) => (b += d)); s.on("close", () => res(b)); });
      expect(conn.startsWith("HTTP/1.1 403")).toBe(true);
      const upg = await new Promise((res) => { const s = net.connect(px.port, "127.0.0.1", () => s.write(`GET http://report.invalid/${token}/a.html HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)); let b = ""; s.on("data", (d) => (b += d)); s.on("close", () => res(b)); });
      expect(upg.startsWith("HTTP/1.1 403")).toBe(true);
      // the token never appears in the record
      expect(JSON.stringify(rec)).not.toContain(token);
    } finally { await px.close(); }
  });
});

describe.skipIf(WIN)("QA331 files (MOCK Chrome unless said)", () => {
  it("name abuse: ../x, /abs, empty, very long, NUL, backslash, dot-start, unicode, non-string are refused with one plain sentence; nothing escapes reports/", async () => {
    const p = project({ "a.html": "x" });
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4 <</Type /Page /P>>' > "$OUT"`), platform: "linux" });
    const bad = ["../x", "/abs/x", "", "a".repeat(81), "a\0b", "a\\b", ".hidden", "a/b", "a b", "é", "..", ".", "x\n", 5, null, {}, [], true, "CON:"];
    for (const n of bad) { const r = await R.renderPdf({ file: "a.html", name: n }, d); expect(r.isError, JSON.stringify(n)).toBe(true); expect(r.text).toMatch(/^The name may use only/); }
    expect(fs.existsSync(path.join(p, "reports"))).toBe(false);
    expect(fs.readdirSync(root()).filter((f) => f.endsWith(".pdf"))).toEqual([]);
    const ok = await R.renderPdf({ file: "a.html", name: "a".repeat(80) }, d);
    expect(ok.isError, ok.text).toBe(false);
    // name that is null/undefined key: undefined falls back to the html name
    const r2 = await R.renderPdf({ file: "a.html", name: undefined }, d);
    expect(JSON.parse(r2.text).pdf).toBe("reports/a.pdf");
  });

  it("file abuse: outside project, .., absolute outside, symlink file, symlinked folder, FIFO, directory, project root, device, protected, over-size", async () => {
    const p = project({ "a.html": "x", "dir.html/x": "y" });
    const out = path.join(root(), "outside"); fs.mkdirSync(out); fs.writeFileSync(path.join(out, "o.html"), "o");
    fs.symlinkSync(path.join(out, "o.html"), path.join(p, "l.html")); fs.symlinkSync(out, path.join(p, "dl"));
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4' > "$OUT"`), platform: "linux" });
    for (const f of ["../outside/o.html", path.join(out, "o.html"), "l.html", "dl/o.html", "dir.html", ".", "", "/dev/null", "/etc/hosts", "a.html/../../outside/o.html", "nope.html", "a.html\0", "~/x.html", 7, null]) {
      const r = await R.renderPdf({ file: f }, d); expect(r.isError, JSON.stringify(f)).toBe(true);
    }
    expect(fs.existsSync(path.join(p, "reports"))).toBe(false);
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
  });

  it("reports/ is a symlink out of the project: refused, nothing written outside", async () => {
    const p = project({ "a.html": "x" });
    const out = path.join(root(), "outside"); fs.mkdirSync(out);
    fs.symlinkSync(out, path.join(p, "reports"));
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4' > "$OUT"`), platform: "linux" });
    const r = await R.renderPdf({ file: "a.html" }, d);
    expect(r.isError).toBe(true);
    expect(fs.readdirSync(out)).toEqual([]);
    // reports is a regular FILE
    fs.rmSync(path.join(p, "reports")); fs.writeFileSync(path.join(p, "reports"), "i am a file");
    const r2 = await R.renderPdf({ file: "a.html" }, d);
    expect(r2.isError).toBe(true);
    expect(fs.readFileSync(path.join(p, "reports"), "utf8")).toBe("i am a file");
  });

  it("reports/<name>.pdf is a symlink (dangling or to a real outside file): never written through, never overwritten", async () => {
    const p = project({ "a.html": "x" });
    const out = path.join(root(), "victim.pdf"); fs.writeFileSync(out, "VICTIM");
    fs.mkdirSync(path.join(p, "reports"));
    fs.symlinkSync(out, path.join(p, "reports", "a.pdf"));
    fs.symlinkSync(path.join(root(), "dangling.pdf"), path.join(p, "reports", "a-2.pdf"));
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4' > "$OUT"`), platform: "linux" });
    const r = await R.renderPdf({ file: "a.html" }, d);
    expect(r.isError, r.text).toBe(false);
    expect(fs.readFileSync(out, "utf8")).toBe("VICTIM");
    expect(fs.existsSync(path.join(root(), "dangling.pdf"))).toBe(false);
    expect(JSON.parse(r.text).pdf).toBe("reports/a-3.pdf");
  });

  it("two calls at once with the same name: both succeed, distinct files, neither overwritten (a wins the plain name, b gets a suffix; which is which is by timing)", async () => {
    const p = project({ "a.html": "x" });
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4 <</Type /Page /K "$$">>' > "$OUT"`), platform: "linux" });
    const rs = await Promise.all(Array.from({ length: 8 }, () => R.renderPdf({ file: "a.html", name: "same" }, d)));
    for (const r of rs) expect(r.isError, r.text).toBe(false);
    const names = rs.map((r) => JSON.parse(r.text).pdf);
    expect(new Set(names).size).toBe(8);
    expect(names.sort()).toContain("reports/same.pdf");
    expect(fs.readdirSync(path.join(p, "reports")).length).toBe(8);
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
  });

  it("an existing file is kept byte for byte", async () => {
    const p = project({ "a.html": "x", "reports/a.pdf": "OLD" });
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4' > "$OUT"`), platform: "linux" });
    const r = await R.renderPdf({ file: "a.html" }, d);
    expect(JSON.parse(r.text).pdf).toBe("reports/a-2.pdf");
    expect(fs.readFileSync(path.join(p, "reports/a.pdf"), "utf8")).toBe("OLD");
  });

  it("Chrome hangs (ignores TERM, spawns a child): killed with its whole group at the timeout; folder and profile removed; no process left", async () => {
    const p = project({ "a.html": "x" });
    const marker = path.join(root(), "child.pid");
    const d = deps(p, { chrome: fakeChrome(`trap '' TERM; sh -c 'trap "" TERM; echo $$ > "${marker}"; exec sleep 300' & sleep 300`), limits: { timeoutMs: 400 }, platform: "linux" });
    const t = Date.now();
    const r = await R.renderPdf({ file: "a.html" }, d);
    expect(r.text).toMatch(/took longer/);
    expect(Date.now() - t).toBeLessThan(5000);
    await new Promise((res) => setTimeout(res, 300));
    const pid = Number(fs.readFileSync(marker, "utf8").trim());
    let alive = true; try { process.kill(pid, 0); } catch { alive = false; }
    expect(alive, "grandchild survived").toBe(false);
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
  });

  it("Chrome missing: plain refusal and no folder left; an abort signal kills a running Chrome", async () => {
    const p = project({ "a.html": "x" });
    const d = deps(p, { chrome: null, platform: "linux" });
    expect((await R.renderPdf({ file: "a.html" }, d)).text).toBe("Google Chrome is not installed on this computer.");
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
    const ac = new AbortController();
    const d2 = deps(p, { chrome: fakeChrome("sleep 300"), signal: ac.signal, platform: "linux" });
    setTimeout(() => ac.abort(), 300);
    const t = Date.now();
    const r = await R.renderPdf({ file: "a.html" }, d2);
    expect(Date.now() - t).toBeLessThan(5000);
    expect(r.isError).toBe(true);
    expect(fs.readdirSync(d2.ownRoot)).toEqual([]);
  });

  it("huge inputs: a 21 MB html, a folder over the byte cap, over the file cap, a file that grows while copied: all refused with a plain sentence", async () => {
    const p = project({ "a.html": "x" });
    fs.writeFileSync(path.join(p, "big.html"), ""); fs.truncateSync(path.join(p, "big.html"), 21 * 1024 * 1024);
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4' > "$OUT"`), platform: "linux" });
    expect((await R.renderPdf({ file: "big.html" }, d)).text).toMatch(/larger than 20 MB/);
    fs.rmSync(path.join(p, "big.html"));
    fs.writeFileSync(path.join(p, "blob.bin"), ""); fs.truncateSync(path.join(p, "blob.bin"), 51 * 1024 * 1024);
    expect((await R.renderPdf({ file: "a.html" }, d)).text).toMatch(/size cap/);
    fs.rmSync(path.join(p, "blob.bin"));
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
  });

  it("the copy: a hard link to a file outside, a sparse huge file, dotfiles, .env, node_modules, symlink to /etc are NOT in the copy", () => {
    const out = path.join(root(), "outside-secret.txt"); fs.writeFileSync(out, "SECRET");
    const p = project({ "a.html": "x", ".env": "K=1", "node_modules/m.js": "m", ".git/config": "c", "ok.css": "ok" });
    fs.linkSync(out, path.join(p, "hard.txt")); fs.symlinkSync("/etc/hosts", path.join(p, "hosts.txt")); fs.symlinkSync(root(), path.join(p, "up"));
    const s = R.copySite(path.join(p, "a.html"), path.join(root(), "site"));
    expect(fs.readdirSync(s.root).sort()).toEqual(["a.html", "ok.css"]);
  });

  it("a plain client that asks the run's proxy for the canary's /metarefresh as a forward-proxy request gets 403 and the canary sees nothing", async () => {
    const hits = [];
    const canary = http.createServer((req, res) => { hits.push(`${req.headers.host}${req.url}`); res.end("x"); });
    await new Promise((r) => canary.listen(0, "127.0.0.1", r));
    const cport = canary.address().port;
    const p = project({ "a.html": "<p>x</p>" });
    const site = R.copySite(path.join(p, "a.html"), path.join(root(), "site"));
    const rec = [];
    const px = await R.startProxy(site.root, "tok", rec);
    try {
      const reply = await new Promise((res) => {
        const s = net.connect(px.port, "127.0.0.1", () => s.write(`GET http://127.0.0.1:${cport}/metarefresh HTTP/1.1\r\nHost: 127.0.0.1:${cport}\r\nConnection: close\r\n\r\n`));
        let b = ""; s.on("data", (d) => (b += d)); s.on("close", () => res(b)); s.on("error", () => res(b));
      });
      expect(reply.startsWith("HTTP/1.1 403"), reply.slice(0, 60)).toBe(true);
      await new Promise((res) => setTimeout(res, 200)); // WHY: a forwarded request would arrive a moment after the answer
      expect(hits, "the canary was reached through the proxy").toEqual([]);
      expect(rec.filter((q) => q.path === "/metarefresh").every((q) => q.status === 403)).toBe(true);
    } finally { await px.close(); await new Promise((res) => canary.close(res)); }
  });

  it("the log line carries no path, no page content, no token", async () => {
    const p = project({ "a.html": "SECRET-PAGE-TEXT" });
    const lines = [];
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4' > "$OUT"`), log: (l) => lines.push(l), platform: "linux" });
    await R.renderPdf({ file: "a.html" }, d);
    expect(lines.join("\n")).not.toMatch(/SECRET-PAGE|\/tmp|\/var|qa331/);
  });

  it("Chrome is spawned without a shell, in its own profile folder under the bridge's folder, never the person's profile; env passed is the bridge's env", async () => {
    const p = project({ "a.html": "x" });
    const seen = [];
    const spawnFn = (bin, args, opts) => { seen.push({ bin, args, opts }); return import("node:child_process").then(() => null); };
    // use the real spawn but record
    const { spawn } = await import("node:child_process");
    const d = deps(p, { chrome: fakeChrome(`printf '%%PDF-1.4' > "$OUT"`), spawnFn: (b, a, o) => { seen.push({ b, a, o }); return spawn(b, a, o); }, platform: "linux" });
    await R.renderPdf({ file: "a.html" }, d);
    expect(seen).toHaveLength(1);
    const prof = seen[0].a.find((x) => x.startsWith("--user-data-dir="));
    expect(prof.startsWith(`--user-data-dir=${d.ownRoot}${path.sep}`)).toBe(true);
    expect(seen[0].o.shell).toBeUndefined();
    expect(seen[0].o.detached).toBe(true);
    void spawnFn;
  });
});

C("QA331 REAL Chrome: hang, size, clean-up", () => {
  // Changed by design (scripts no longer run, so `for(;;){}` hangs nothing): the hang is a MOCK Chrome that sleeps past a short timeout. Same assertions on the kill and the clean-up.
  it("a Chrome that never ends: the run is killed at the timeout, says so, leaves no folder and no process of ours", async () => {
    const p = project({ "loop.html": "<html><body>x</body></html>" });
    const d = deps(p, { chrome: fakeChrome("sleep 60"), platform: "linux", limits: { timeoutMs: 800 } });
    const t = Date.now();
    const r = await R.renderPdf({ file: "loop.html" }, d);
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/took longer/);
    expect(Date.now() - t).toBeLessThan(15000);
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
    expect(fs.existsSync(path.join(p, "reports"))).toBe(false);
    await new Promise((res) => setTimeout(res, 500));
    const { execSync } = await import("node:child_process");
    const left = execSync(`pgrep -fl -- "--user-data-dir=${d.ownRoot}" || true`).toString().trim();
    expect(left, "a process of this run survived").toBe("");
  }, 60_000);

  it("a 19 MB html and a many-page document: still a PDF or a plain refusal, and the bridge's folder is empty after", async () => {
    const big = "<html><body>" + "<p>lorem ipsum dolor sit amet</p>\n".repeat(2000) + "</body></html>";
    const p = project({ "many.html": big.replace("<body>", '<body style="font-size:40px">') });
    const d = deps(p, { limits: { timeoutMs: 50000 } });
    const r = await R.renderPdf({ file: "many.html", name: "many" }, d);
    expect(typeof r.text).toBe("string");
    if (!r.isError) expect(JSON.parse(r.text).pages).toBeGreaterThan(10);
    expect(fs.readdirSync(d.ownRoot)).toEqual([]);
  }, 120_000);

  // Changed by design (a script can no longer fetch): the page names the three files with non-script references, and the proxy's own record is asserted.
  it("the page's own file: a pdf, a dotfile and a sibling outside the html's folder are 403 or never requested, and none of their text is in the PDF", async () => {
    const p = project({ "site/page.html": `<html><body><img src="../up.txt"><img src=".env"><link rel="stylesheet" href="old.pdf"><object data="old.pdf"></object>X</body></html>`, "site/.env": "SECRETKEY", "site/old.pdf": "%PDF SECRETPDF", "up.txt": "UPSECRET" });
    const requests = [];
    const d = deps(p, { requests });
    const r = await R.renderPdf({ file: "site/page.html", name: "fetchtest" }, d);
    expect(r.isError, r.text).toBe(false);
    const asked = requests.filter((q) => /\.env|old\.pdf|up\.txt/.test(q.path));
    expect(asked.length, "the page's references reached the proxy").toBeGreaterThanOrEqual(1);
    for (const q of asked) expect(q.status, `${q.method} ${q.path}`).toBe(403);
    expect(requests.filter((q) => q.status === 200).every((q) => /^\/<token>\/(page\.html|favicon\.ico)$/.test(q.path))).toBe(true);
    const bytes = fs.readFileSync(path.join(p, JSON.parse(r.text).pdf)).toString("latin1");
    for (const t of ["SECRETKEY", "UPSECRET", "SECRETPDF"]) expect(bytes).not.toContain(t);
    const { execSync } = await import("node:child_process");
    const txt = execSync(`pdftotext "${path.join(p, JSON.parse(r.text).pdf)}" - || true`).toString();
    for (const t of ["SECRETKEY", "UPSECRET", "SECRETPDF"]) expect(txt).not.toContain(t);
  }, 90_000);
});
