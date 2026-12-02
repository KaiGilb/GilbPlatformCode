// @vitest-environment node
// outside hosts: the check of the built files against the live policy, before anything is sent. A fake fetch. No network.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { PUBLISH_MAX_BYTES, PUBLISH_MAX_FILES, findBlockedHosts, publishCommand, readSiteDeclaration } from "../connector/gilb-connector.mjs";

const NAME = "my-app";
const ORIGIN = "https://door.example";
const WORKER = "https://ingest.example.workers.dev";
const TICKET = "ticket-secret-value-xyz";
const dirs = [];
const KEEP_ONLY = "Keep only the hosts the app calls or shows pictures from. Leave out plain links. Put picture hosts under images.";
const NO_UNDECLARED = "outside hosts check: found no undeclared outside host in the built files (an address the app puts together at run time can not be seen)";

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const enc = new TextEncoder();
const file = (path, text) => ({ path, bytes: enc.encode(text) });
const scan = (files, declaration = null) => findBlockedHosts(files, declaration);
const hostsOf = (result) => result.blocked.map((b) => b.host);
const one = (result, host) => result.blocked.find((b) => b.host === host);

describe("readSiteDeclaration", () => {
  it("is null when there is no file", () => {
    expect(readSiteDeclaration([file("index.html", "x")])).toBeNull();
  });

  it("reads connect, images and upstreams", () => {
    const body = { outside: { connect: ["https://a.example.org"], images: ["https://*.b.example.org"], upstreams: [{ name: "tides", origin: "https://data.example.com", paths: ["/v1/"], perSecond: 2 }] } };
    const d = readSiteDeclaration([file("gilb-site.json", JSON.stringify(body))]);
    expect(d.connect).toEqual(["https://a.example.org"]);
    expect(d.images).toEqual(["https://*.b.example.org"]);
    expect(d.upstreams).toEqual([{ name: "tides", origin: "https://data.example.com", paths: ["/v1/"] }]);
    expect(d.raw).toEqual(body);
  });

  it("accepts an object with no outside key", () => {
    const d = readSiteDeclaration([file("gilb-site.json", "{}")]);
    expect(d).toMatchObject({ connect: [], images: [], upstreams: [] });
  });

  it.each([
    ["not json", "{nope", "gilb-site.json is not valid JSON"],
    ["an array", "[]", "gilb-site.json must be a JSON object"],
    ["outside as a list", '{"outside":[]}', "outside must be an object"],
    ["connect not a list", '{"outside":{"connect":"https://a.org"}}', "outside.connect must be a list of text"],
    ["images with a number", '{"outside":{"images":[1]}}', "outside.images must be a list of text"],
    ["upstreams not a list", '{"outside":{"upstreams":{}}}', "outside.upstreams must be a list"],
    ["upstream without origin", '{"outside":{"upstreams":[{"name":"x"}]}}', "each upstream needs"],
  ])("refuses %s", (_label, text, message) => {
    expect(() => readSiteDeclaration([file("gilb-site.json", text)])).toThrow(message);
  });

  it("refuses a root file with other letter case and names the exact name", () => {
    expect(() => readSiteDeclaration([file("Gilb-Site.json", "{}")])).toThrow("must be named exactly gilb-site.json");
  });

  it("does not read a gilb-site.json that is not at the root", () => {
    expect(readSiteDeclaration([file("sub/gilb-site.json", "{nope")])).toBeNull();
  });
});

describe("findBlockedHosts: markup", () => {
  it("reads img src, srcset (all candidates), poster, link by rel, image href, use href and style url()", () => {
    const html = `<!doctype html>
<link rel="stylesheet" href="https://css.example.net/a.css?key=SECRET">
<link rel="icon" href="https://icon.example.net/i.png">
<link rel="preload" as="font" href="https://pre-font.example.net/f.woff2">
<link rel="modulepreload" href="https://mod.example.net/m.js">
<link rel="manifest" href="https://manifest.example.net/m.json">
<link rel="canonical" href="https://canon.example.net/">
<link rel="alternate" href="https://alt.example.net/">
<link rel="license" href="https://lic.example.net/">
<img src="https://img.example.net/a.png" srcset="https://s1.example.net/a.png 1x, https://s2.example.net/a.png 2x">
<video poster="https://poster.example.net/p.jpg" src="https://media.example.net/v.mp4"></video>
<svg><image xlink:href="https://svgimg.example.net/x.png"/><use href="https://use.example.net/s.svg#a"/></svg>
<div style="background:url('https://style.example.net/b.png#frag')"></div>
<img src="//proto.example.net/p.png">
<iframe src="https://frame.example.net/"></iframe>
<script src="https://script.example.net/s.js"></script>
<a href="https://plain-link.example.net/page">link</a>
<!-- <img src="https://commented.example.net/x.png"> -->`;
    const r = scan([file("index.html", html)]);
    const use = (h) => one(r, h)?.use;
    expect(use("css.example.net")).toBe("stylesheet");
    expect(use("icon.example.net")).toBe("image");
    expect(use("pre-font.example.net")).toBe("font");
    expect(use("mod.example.net")).toBe("script");
    expect(use("manifest.example.net")).toBe("other");
    expect(use("img.example.net")).toBe("image");
    expect(use("s1.example.net")).toBe("image");
    expect(use("s2.example.net")).toBe("image");
    expect(use("poster.example.net")).toBe("image");
    expect(use("media.example.net")).toBe("other");
    expect(use("svgimg.example.net")).toBe("image");
    expect(use("use.example.net")).toBe("image");
    expect(use("style.example.net")).toBe("image");
    expect(use("proto.example.net")).toBe("image");
    expect(use("frame.example.net")).toBe("frame");
    expect(use("script.example.net")).toBe("script");
    for (const h of ["canon.example.net", "alt.example.net", "lic.example.net", "plain-link.example.net", "commented.example.net"]) expect(hostsOf(r)).not.toContain(h);
    expect(one(r, "css.example.net")).toMatchObject({ sure: true, file: "index.html", sample: "https://css.example.net/a.css" });
    expect(one(r, "style.example.net").sample).toBe("https://style.example.net/b.png");
    expect(one(r, "css.example.net").note).toContain("bundle it in the app");
    expect(one(r, "img.example.net").note).toBeUndefined();
  });

  it("scans an inline script as script text and skips JSON blocks", () => {
    const html = `<script>fetch("https://inline.example.net/api")</script><script type="application/ld+json">{"@id":"https://schema.example.net/x"}</script>`;
    const r = scan([file("index.html", html)]);
    expect(hostsOf(r)).toEqual(["inline.example.net"]);
    expect(one(r, "inline.example.net")).toMatchObject({ use: "script-text", sure: false });
  });

  it("reads svg files and ignores xmlns", () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><image href="https://pic.example.net/p.png"/><style>@font-face{src:url(https://f.example.net/f.woff)}</style></svg>`;
    const r = scan([file("icon.svg", svg)]);
    expect(hostsOf(r)).toEqual(["f.example.net", "pic.example.net"]);
    expect(one(r, "f.example.net").use).toBe("font");
  });
});

describe("findBlockedHosts: css and scripts", () => {
  it("reads url() and @import, drops comments, calls @font-face urls fonts", () => {
    const css = `/* https://comment.example.net/x.png */
@import "https://imp1.example.net/a.css";
@import url(https://imp2.example.net/b.css);
.a{background:url(https://bg.example.net/a.png)}
@font-face{font-family:x;src:url("https://font.example.net/f.woff2") format("woff2")}
.b{background:url(data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg'/>)}
.c{background:url(/local/x.png)}
.d::after{content:"https://string.example.net/"}`;
    const r = scan([file("assets/a.css", css)]);
    expect(hostsOf(r)).toEqual(["bg.example.net", "font.example.net", "imp1.example.net", "imp2.example.net"]);
    expect(one(r, "bg.example.net").use).toBe("image");
    expect(one(r, "font.example.net").use).toBe("font");
    expect(one(r, "imp1.example.net").use).toBe("stylesheet");
    expect(one(r, "imp2.example.net").use).toBe("stylesheet");
  });

  it("reads every http(s) and ws(s) literal in a script as 'may be blocked'", () => {
    const js = `const a="https://api.example.net/v2?token=SECRET#x",b='wss://sock.example.net/live',c=\`http://insecure.example.net/p\`;`;
    const r = scan([file("assets/app.js", js), file("assets/mod.mjs", `x("https://mjs.example.net")`)]);
    expect(hostsOf(r)).toEqual(["api.example.net", "insecure.example.net", "mjs.example.net", "sock.example.net"]);
    expect(one(r, "api.example.net")).toMatchObject({ use: "script-text", sure: false, file: "assets/app.js", sample: "https://api.example.net/v2" });
    expect(one(r, "insecure.example.net").note).toContain("http, not https");
  });

  it("skips never-loaded strings, a host built at run time, data: content, .map files and big files", () => {
    const js = [
      `"http://www.w3.org/1999/xhtml","http://www.w3.org/1999/xlink","http://www.w3.org/2000/svg","http://www.w3.org/1998/Math/MathML","http://www.w3.org/XML/1998/namespace","http://www.w3.org/2000/xmlns/"`,
      `"https://react.dev/errors/"+x,"https://reactjs.org/docs/error-decoder.html?invariant="`,
      "`https://${host}/x`",
      `"data:image/svg+xml,<svg xmlns='http://other.example.net/ns'/>"`,
    ].join(";");
    const r = scan([file("a.js", js), file("a.js.map", `"https://map.example.net/x"`), { path: "big.js", bytes: enc.encode(`"https://big.example.net/" ${"x".repeat(5 * 1024 * 1024)}`) }]);
    expect(hostsOf(r)).toEqual([]);
  });

  it("reports a loopback address with a port separately, and one without a port not at all", () => {
    const local = ["local", "host"].join("");
    const loop = ["127", "0", "0", "1"].join(".");
    const js = `a="http://${local}:5173/api",b="http://${loop}:8787",c=new URL(x,"http://${local}")`;
    const r = scan([file("a.js", js)]);
    expect(r.blocked).toEqual([]);
    expect(r.local.map((l) => l.host)).toEqual([`${loop}:8787`, `${local}:5173`]);
  });

  it("allows the platform's own domain and anything under it", () => {
    const apex = ["gilb", "com"].join(".");
    const js = `a="https://${apex}/x",b="https://id.${apex}/ext/y",c="https://deep.sub.${apex}/z",d="https://not${apex}/q",e="https://${apex}.evil.example/q"`;
    expect(hostsOf(scan([file("a.js", js)]))).toEqual([`${apex}.evil.example`, `not${apex}`]);
  });
});

describe("findBlockedHosts: the declaration", () => {
  const html = (body) => file("index.html", body);

  it("allows an image host through images and not through connect", () => {
    const img = html(`<img src="https://img.example.org/a.png">`);
    expect(scan([img], { images: ["https://img.example.org"] }).blocked).toEqual([]);
    expect(hostsOf(scan([img], { connect: ["https://img.example.org"] }))).toEqual(["img.example.org"]);
  });

  it("allows a script literal through connect or images", () => {
    const js = file("a.js", `a("https://api.example.org/x")`);
    expect(scan([js], { connect: ["https://api.example.org"] }).blocked).toEqual([]);
    expect(scan([js], { images: ["https://api.example.org"] }).blocked).toEqual([]);
    expect(hostsOf(scan([js], {}))).toEqual(["api.example.org"]);
  });

  it("reads a wildcard the way the policy does: subdomains at any depth, not the bare domain", () => {
    const d = { images: ["https://*.archive.org"] };
    const page = (h) => html(`<img src="https://${h}/a.png">`);
    expect(scan([page("x.archive.org")], d).blocked).toEqual([]);
    expect(scan([page("x.y.archive.org")], d).blocked).toEqual([]);
    expect(hostsOf(scan([page("archive.org")], d))).toEqual(["archive.org"]);
    expect(hostsOf(scan([page("xarchive.org")], d))).toEqual(["xarchive.org"]);
  });

  it("never matches http:// to an outside host, and keeps a different port apart", () => {
    const d = { images: ["https://img.example.org"], connect: ["https://api.example.org"] };
    expect(hostsOf(scan([html(`<img src="http://img.example.org/a.png">`)], d))).toEqual(["img.example.org"]);
    expect(hostsOf(scan([html(`<img src="https://img.example.org:8443/a.png">`)], d))).toEqual(["img.example.org:8443"]);
  });

  it("cannot declare a script, style sheet, font or frame", () => {
    const d = { connect: ["https://x.example.org"], images: ["https://x.example.org"] };
    const r = scan([html(`<script src="https://x.example.org/a.js"></script>`)], d);
    expect(one(r, "x.example.org")).toMatchObject({ use: "script", sure: true });
  });

  it("notes a host declared only as an upstream origin and seen in a script", () => {
    const d = { upstreams: [{ name: "tides", origin: "https://data.example.com", paths: ["/v1/"] }] };
    const r = scan([file("a.js", `fetch("https://data.example.com/v1/x")`)], d);
    expect(one(r, "data.example.com").note).toContain("must call the /ext/site/ address and not the host itself");
  });

  it("keeps one entry per host and prefers a sure one", () => {
    const r = scan([file("a.js", `"https://both.example.net/x"`), file("z.css", `a{background:url(https://both.example.net/y.png)}`)]);
    expect(r.blocked).toHaveLength(1);
    expect(r.blocked[0]).toMatchObject({ use: "image", sure: true, file: "z.css" });
  });
});

describe("findBlockedHosts: speed", () => {
  it("reads a 4 MB script on one line in under 2 seconds", () => {
    const parts = [];
    for (let i = 0; i < 40000; i += 1) parts.push(`a${i}="https://h${i % 50}.example.net/p${i}",b=function(x){return x+"http"+"://"}`);
    let line = parts.join(";");
    while (line.length < 4 * 1024 * 1024) line += `;${line.slice(0, 1000)}`;
    const noisy = `${line};"https://${"a".repeat(3 * 1024 * 1024)}`;
    const started = Date.now();
    const r = scan([file("big.js", line), file("noisy.js", noisy)]);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(r.blocked.length).toBeGreaterThan(40);
  });

  it("reads unclosed tags and quotes on a long line in linear time", () => {
    const text = `<img src="https://a.example.net/x ${"<a b='".repeat(300000)}`;
    const started = Date.now();
    scan([file("index.html", text)]);
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

// ---- the publish command -------------------------------------------------------------------------------------------

function tempEnv() {
  const home = mkdtempSync(join(tmpdir(), "gilb-out-home-"));
  dirs.push(home);
  return { PATH: process.env.PATH, HOME: home, GILB_HOME: home, GILB_CONNECTOR_HOME: join(home, ".gilb-connector") };
}

function siteDir(files) {
  const dir = mkdtempSync(join(tmpdir(), "gilb-out-site-"));
  dirs.push(dir);
  for (const [name, data] of Object.entries(files)) {
    const path = join(dir, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, data);
  }
  return dir;
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function fake() {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const path = new URL(String(url)).pathname;
    if (path === "/base/client/register") return json(200, { clientId: "client-pub-1" });
    if (path === "/base/oauth/token") return json(200, { access_token: "access-token-pub-SECRET-value", expires_in: 3600, scope: "base.write" });
    if (path === "/base/e/first-use") return new Response(null, { status: 204 });
    if (path === "/base/publish/ticket") {
      return json(200, { ticket: TICKET, expiresAt: "2030-01-01T00:00:00.000Z", kind: "app", siteName: NAME, maxFiles: PUBLISH_MAX_FILES, maxBytes: PUBLISH_MAX_BYTES, workerUrl: WORKER });
    }
    if (path === "/publish") return json(200, { url: `https://${NAME}.pages.dev`, siteState: "t:SiteStateLive", ticket: TICKET });
    return json(404, { error: "no such door" });
  };
  return { calls, fetchImpl };
}

async function run(argv, env, fetchImpl) {
  const stdout = [];
  const stderr = [];
  const code = await publishCommand(argv, { env, fetchImpl, stdout: (l) => stdout.push(l), stderr: (l) => stderr.push(l), retryWaitMs: 0 });
  return { code, stdout, stderr: stderr.join("\n") };
}

const HTML = `<!doctype html><img src="https://covers.example.net/x.png?k=SECRET"><script src="/assets/a.js"></script>`;
const JS = `fetch("https://api.other.org/v2")`;
const SITE = JSON.stringify({ outside: { connect: ["https://api.example.org"], images: ["https://*.archive.org"], upstreams: [{ name: "tides", origin: "https://data.example.com", paths: ["/v1/"], redirects: [], perSecond: 2 }] } });

describe("publish prints the outside hosts", () => {
  it("--dry-run prints the declaration, the warning and the file to paste, and calls nothing", async () => {
    const dir = siteDir({ "index.html": HTML, "assets/a.js": JS, "gilb-site.json": SITE });
    const { calls, fetchImpl } = fake();
    const r = await run(["--dir", dir, "--name", NAME, "--origin", ORIGIN, "--dry-run"], tempEnv(), fetchImpl);
    expect(r.code).toBe(0);
    expect(calls).toEqual([]);
    const text = r.stdout.join("\n");
    expect(text.indexOf("dry-run (no network call)")).toBe(0);
    expect(r.stdout.slice(r.stdout.indexOf("outside hosts this site declares (gilb-site.json):"))).toEqual([
      "outside hosts this site declares (gilb-site.json):",
      "  connect: https://api.example.org",
      "  images: https://*.archive.org",
      `  upstream tides: https://data.example.com /v1/ -> ${ORIGIN}/ext/site/${NAME}/tides/v1/`,
      "WARNING: 2 outside hosts in the built files are not declared. The live site blocks calls to them and pictures from them:",
      "  api.other.org  in a script (a plain link is fine)  assets/a.js  https://api.other.org/v2",
      "  covers.example.net  image in index.html  https://covers.example.net/x.png",
      "To allow a host, add it to gilb-site.json at the top of the built folder (Vite: public/gilb-site.json), build and publish again:",
      KEEP_ONLY,
      JSON.stringify({
        outside: {
          connect: ["https://api.example.org", "https://api.other.org"],
          images: ["https://*.archive.org", "https://covers.example.net"],
          upstreams: [{ name: "tides", origin: "https://data.example.com", paths: ["/v1/"], redirects: [], perSecond: 2 }],
        },
      }).replace(/^/, "  "),
    ]);
    expect(text).not.toContain("SECRET");
  });

  it("says none and nothing blocked for a clean site", async () => {
    const dir = siteDir({ "index.html": "<!doctype html><p>hi</p>" });
    const r = await run(["--dir", dir, "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(r.stdout.slice(-2)).toEqual(["outside hosts this site declares: none", "outside hosts check: found no undeclared outside host in the built files (an address the app puts together at run time can not be seen)"]);
  });

  it("the suggested file for a site with no declaration is the short one", async () => {
    const dir = siteDir({ "index.html": HTML, "assets/a.js": JS });
    const r = await run(["--dir", dir, "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(r.stdout.slice(-2)).toEqual([KEEP_ONLY, `  {"outside":{"connect":["https://api.other.org"],"images":["https://covers.example.net"]}}`]);
  });

  it("a real publish prints the warning before the ticket request and still ends with the address and state", async () => {
    const dir = siteDir({ "index.html": HTML, "assets/a.js": JS });
    const { calls, fetchImpl } = fake();
    const out = [];
    const original = fetchImpl;
    const wrapped = async (url, init) => {
      if (new URL(String(url)).pathname === "/base/publish/ticket") out.push(`ticket-request after ${out.length} lines`);
      return original(url, init);
    };
    const stdout = [];
    const code = await publishCommand(["--dir", dir, "--name", NAME, "--origin", ORIGIN], {
      env: tempEnv(),
      fetchImpl: wrapped,
      stdout: (l) => {
        stdout.push(l);
        out.push(l);
      },
      stderr: () => undefined,
      retryWaitMs: 0,
    });
    expect(code).toBe(0);
    const warnAt = out.findIndex((l) => l.startsWith("WARNING: 2 outside hosts"));
    const ticketAt = out.findIndex((l) => l.startsWith("ticket-request"));
    expect(warnAt).toBeGreaterThanOrEqual(0);
    expect(warnAt).toBeLessThan(ticketAt);
    expect(stdout.slice(-2)).toEqual([`https://${NAME}.pages.dev`, "t:SiteStateLive"]);
    expect(calls.some((c) => c.endsWith("/publish"))).toBe(true);
  });

  it.each([
    ["invalid JSON", { "index.html": "<p>x</p>", "gilb-site.json": "{nope" }, "gilb-site.json is not valid JSON"],
    ["wrong shape", { "index.html": "<p>x</p>", "gilb-site.json": '{"outside":{"connect":"x"}}' }, "outside.connect must be a list of text"],
    ["other letter case", { "index.html": "<p>x</p>", "Gilb-Site.json": "{}" }, "must be named exactly gilb-site.json"],
  ])("%s stops before any network call", async (_label, files, message) => {
    const dir = siteDir(files);
    const { calls, fetchImpl } = fake();
    for (const extra of [[], ["--dry-run"]]) {
      const r = await run(["--dir", dir, "--name", NAME, "--origin", ORIGIN, ...extra], tempEnv(), fetchImpl);
      expect(r.code).toBe(2);
      expect(r.stderr).toContain(message);
      expect(r.stdout).toEqual([]);
    }
    expect(calls).toEqual([]);
  });

  it("caps the list at 40 hosts and says how many more", async () => {
    const imgs = Array.from({ length: 45 }, (_, i) => `<img src="https://h${String(i).padStart(2, "0")}.example.net/a.png">`).join("");
    const dir = siteDir({ "index.html": imgs });
    const r = await run(["--dir", dir, "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(r.stdout).toContain("WARNING: 45 outside hosts in the built files are not declared. The live site blocks calls to them and pictures from them:");
    expect(r.stdout).toContain("  and 5 more");
    expect(r.stdout.filter((l) => l.startsWith("  h")).length).toBe(40);
  });

  it("warns about an address that points at this computer", async () => {
    const local = ["local", "host"].join("");
    const dir = siteDir({ "index.html": '<script src="/a.js"></script>', "a.js": `fetch("http://${local}:8787/x")` });
    const r = await run(["--dir", dir, "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(r.stdout).toContain("outside hosts check: found no undeclared outside host in the built files (an address the app puts together at run time can not be seen)");
    expect(r.stdout).toContain("WARNING: 1 address in the built files points at this computer and will not work live:");
    expect(r.stdout.at(-1)).toBe(`  ${local}:8787  in a.js  http://${local}:8787/x`);
  });
});

describe("batch 4 review fixes", () => {
  const html = (body) => file("index.html", body);

  it("never allows ws:// or wss://, whatever is declared, and not for the platform's own domain", () => {
    const apex = ["gilb", "com"].join(".");
    const js = file("a.js", `a("wss://sock.example.org/live"),b("ws://plain.example.org/x"),c("wss://live.${apex}/y")`);
    const d = { connect: ["https://sock.example.org", "https://*.example.org", `https://*.${apex}`], images: ["https://sock.example.org"] };
    const r = scan([js], d);
    expect(r.blocked.map((b) => b.sample)).toEqual([`wss://live.${apex}/y`, "ws://plain.example.org/x", "wss://sock.example.org/live"]);
    for (const b of r.blocked) expect(b.note).toBe("live connections (WebSocket) can not be declared");
  });

  it("keeps a wss entry and an https entry of the same host apart", () => {
    const js = file("a.js", `a("wss://both.example.org/s"),b("https://both.example.org/api")`);
    const r = scan([js]);
    expect(r.blocked.map((b) => b.sample).sort()).toEqual(["https://both.example.org/api", "wss://both.example.org/s"]);
    const suggestion = [];
    return run(["--dir", siteDir({ "index.html": "<p>x</p>", "a.js": `a("wss://both.example.org/s"),b("https://both.example.org/api")` }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl).then((out) => {
      suggestion.push(out.stdout.at(-1));
      expect(suggestion[0]).toBe(`  {"outside":{"connect":["https://both.example.org"]}}`);
      expect(out.stdout.join("\n")).toContain("WARNING: 2 outside hosts");
    });
  });

  it("never puts a wss-only host in the suggestion", async () => {
    const dir = siteDir({ "index.html": "<p>x</p>", "a.js": `a("wss://sock.example.org/s")` });
    const r = await run(["--dir", dir, "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    const text = r.stdout.join("\n");
    expect(text).toContain("WARNING: 1 outside host in the built files is not declared. The live site blocks calls to it and pictures from it:");
    expect(text).not.toContain("To allow a host");
    expect(text).not.toContain('{"outside"');
  });

  it("finds an address written with escaped slashes and reads them as slashes", () => {
    const js = file("a.js", String.raw`a="https:\/\/esc.example.net\/x\/y?k=SECRET",b="wss:\/\/esc2.example.net\/s",c="https://plain.example.net\/z"`);
    const r = scan([js]);
    expect(r.blocked.map((b) => b.sample)).toEqual(["https://esc.example.net/x/y", "wss://esc2.example.net/s", "https://plain.example.net/z"].sort((x, y) => (x.split("//")[1] < y.split("//")[1] ? -1 : 1)));
    expect(one(r, "esc.example.net").use).toBe("script-text");
  });

  it("finds escaped addresses in a 4 MB line in linear time", () => {
    const line = String.raw`a="https:\/\/h.example.net\/p",b=":\/\/",c="x://y"`;
    const text = Array.from({ length: Math.ceil((4 * 1024 * 1024) / line.length) }, () => line).join(";");
    const started = Date.now();
    const r = scan([file("big.js", text)]);
    expect(Date.now() - started).toBeLessThan(2000);
    expect(hostsOf(r)).toEqual(["h.example.net"]);
  });

  it("does not claim 'nothing is blocked' for a clean site, and adds no bracket to a WARNING", async () => {
    const clean = await run(["--dir", siteDir({ "index.html": "<p>x</p>", "a.js": "fetch(`https://${h}.foo.org/`)" }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(clean.stdout.at(-1)).toBe(NO_UNDECLARED);
    expect(clean.stdout.join("\n")).not.toContain("is blocked");
    const warned = await run(["--dir", siteDir({ "index.html": "<p>x</p>", "a.js": `fetch("https://api.other.org/v2")` }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(warned.stdout.join("\n")).not.toContain("put together at run time");
  });

  it("the WARNING headline is singular for one host and plural for more", async () => {
    const one1 = await run(["--dir", siteDir({ "index.html": '<img src="https://a.example.net/x.png">' }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(one1.stdout).toContain("WARNING: 1 outside host in the built files is not declared. The live site blocks calls to it and pictures from it:");
    const two = await run(["--dir", siteDir({ "index.html": '<img src="https://a.example.net/x.png"><img src="https://b.example.net/x.png">' }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(two.stdout).toContain("WARNING: 2 outside hosts in the built files are not declared. The live site blocks calls to them and pictures from them:");
  });

  it("prints the keep-only sentence only when a script-text host is in the suggestion", async () => {
    const pictures = await run(["--dir", siteDir({ "index.html": '<img src="https://a.example.net/x.png">' }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    expect(pictures.stdout.join("\n")).toContain("To allow a host");
    expect(pictures.stdout).not.toContain(KEEP_ONLY);
    const scripts = await run(["--dir", siteDir({ "index.html": "<p>x</p>", "a.js": `fetch("https://api.other.org/v2")` }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    const at = scripts.stdout.indexOf(KEEP_ONLY);
    expect(at).toBeGreaterThan(0);
    expect(scripts.stdout[at + 1]).toContain('{"outside"');
  });

  it("leaves a host with a port and an upstream origin host out of the suggestion, with a note", async () => {
    const site = JSON.stringify({ outside: { upstreams: [{ name: "tides", origin: "https://data.example.com", paths: ["/v1/"] }] } });
    const js = `a("https://data.example.com/v1/x"),b("https://port.example.net:8443/api"),c("https://ok.example.net/api")`;
    const r = await run(["--dir", siteDir({ "index.html": "<p>x</p>", "a.js": js, "gilb-site.json": site }), "--name", NAME, "--dry-run"], tempEnv(), fake().fetchImpl);
    const text = r.stdout.join("\n");
    expect(text).toContain("a port can not be declared");
    expect(text).toContain("the app must call the /ext/site/ address and not the host itself");
    const json = JSON.parse(r.stdout.at(-1));
    expect(json.outside.connect).toEqual(["https://ok.example.net"]);
    expect(json.outside.upstreams).toHaveLength(1);
  });

  it("a host with a port gets the note in the scan result", () => {
    expect(one(scan([html('<img src="https://p.example.net:8443/a.png">')]), "p.example.net:8443").note).toBe("a port can not be declared");
  });
});
