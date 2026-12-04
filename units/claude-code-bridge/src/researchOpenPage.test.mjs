// @vitest-environment node
// ResearchHandOff release A: open_page. The tests use a fake name lookup and a fake transport that forwards every request to a
// local server on 127.0.0.1. The production code does not know about that: only the fake swaps the address and the port.
import http from "node:http";
import zlib from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import * as web from "../bridge/bridge.mjs";

const {
  checkPageAddress,
  sameSearchAddress,
  isForbiddenAddress,
  pinnedLookup,
  openPage,
  pageHtmlToText,
  openPageInRun,
  PageStore,
  PAGES_PER_RUN,
} = web;

const PUBLIC = "93.184.216.34";
const servers = [];
afterEach(async () => {
  while (servers.length > 0) {
    const s = servers.pop();
    s.closeAllConnections?.();
    await new Promise((resolve) => s.close(resolve));
  }
});

/** Starts a local server; `handler(req, res)` answers. */
async function serve(handler) {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

/** A fake transport: records the request, then asks the local server (address and port replaced here only). */
function fakeTransport(server, calls) {
  return (req) =>
    new Promise((resolve, reject) => {
      calls.push(req);
      const r = http.request(
        { hostname: "127.0.0.1", port: server.address().port, path: req.path, method: "GET", headers: req.headers, agent: false, signal: req.signal },
        resolve,
      );
      r.on("error", reject);
      r.end();
    });
}

/** A fake lookup: `table` maps a host to a list of addresses, or to a function returning one. Records every call. */
function fakeLookup(table = {}, calls = []) {
  const fn = async (host) => {
    calls.push(host);
    const entry = table[host] ?? [PUBLIC];
    const list = typeof entry === "function" ? entry(calls.filter((h) => h === host).length) : entry;
    return list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  };
  return fn;
}

/** Everything a test needs: a server answering with `handler`, fakes, and a ready `open(url, extra)`. */
async function rig(handler, { table, allowedList } = {}) {
  const server = await serve(handler);
  const transportCalls = [];
  const lookupCalls = [];
  const transport = fakeTransport(server, transportCalls);
  const lookupAll = fakeLookup(table, lookupCalls);
  const open = (url, extra = {}) =>
    openPage(url, { allowed: async () => allowedList ?? [url], lookupAll, transport, now: () => new Date("2026-12-03T23:59:59Z"), ...extra });
  return { server, transportCalls, lookupCalls, transport, lookupAll, open };
}

const textPage = (body, type = "text/plain") => (req, res) => {
  res.writeHead(200, { "content-type": type });
  res.end(body);
};

describe("Address", () => {
  const refusedUrls = [
    "file:///etc/passwd",
    "ftp://example.com/",
    "https://user:pw@example.com/",
    "https://user@example.com/",
    "https://:pw@example.com/",
    "https://example.com:8080/",
    "http://127.0.0.1/",
    "http://0x7f.1/",
    "http://2130706433/",
    "http://[::1]/",
    "http://[::ffff:10.0.0.1]/",
    "http://localhost/",
    "http://localhost./",
    "http://app.localhost/",
    "http://printer.local/",
    "http://svc.internal/",
    "http://router/",
    "http://nas.home.arpa/",
    "http://box.lan/",
    "http://wiki.intranet/",
    "http://files.corp/",
    "not a url",
  ];
  for (const url of refusedUrls) {
    it(`refuses ${url} and makes no lookup and no transport call`, async () => {
      const r = await rig(textPage("hello"));
      expect("error" in checkPageAddress(url)).toBe(true);
      const result = await r.open(url);
      expect(result.ok).toBe(false);
      expect(r.lookupCalls).toEqual([]);
      expect(r.transportCalls).toEqual([]);
    });
  }
  it("says the right words for the scheme, the user part and the local address", () => {
    expect(checkPageAddress("file:///etc/passwd")).toEqual({ error: "Only http and https pages can be opened." });
    expect(checkPageAddress("http://127.0.0.1/")).toEqual({ error: "That address points at this computer or its network, so it was not opened." });
    expect(checkPageAddress("http://printer.local/")).toEqual({ error: "That address points at this computer or its network, so it was not opened." });
  });
  it("refuses a 251-character address and accepts exactly 250", () => {
    const base = "https://www.example.org/";
    const at250 = base + "a".repeat(250 - base.length);
    const at251 = at250 + "a";
    expect(at250.length).toBe(250);
    expect(at251.length).toBe(251);
    expect("url" in checkPageAddress(at250)).toBe(true);
    expect("error" in checkPageAddress(at251)).toBe(true);
  });
  it("accepts a good address and drops the fragment", () => {
    const r = checkPageAddress("https://www.example.org/a?b=1#frag");
    expect("url" in r).toBe(true);
    expect(r.url.href).toBe("https://www.example.org/a?b=1");
  });
  it("accepts the ports 80 and 443 and a trailing dot on the name", () => {
    expect("url" in checkPageAddress("http://example.com:443/")).toBe(true);
    expect("url" in checkPageAddress("https://example.com:80/")).toBe(true);
    expect("url" in checkPageAddress("https://example.com./")).toBe(true);
    expect("url" in checkPageAddress("http://example.com:80/")).toBe(true);
  });
  it("a name that only ends like a private suffix is not refused", () => {
    expect("url" in checkPageAddress("https://notlocal.com/")).toBe(true);
    expect("url" in checkPageAddress("https://local.example.com/")).toBe(true);
    expect("url" in checkPageAddress("https://lan.example.com/")).toBe(true);
    expect("url" in checkPageAddress("https://corporate.example.com/")).toBe(true);
  });
});

describe("isForbiddenAddress", () => {
  it("forbids the private, loopback, link-local and metadata addresses", () => {
    for (const bad of ["169.254.169.254", "127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "100.64.0.1", "0.0.0.0", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isForbiddenAddress(bad), `${bad} must be forbidden`).toBe(true);
    }
    for (const bad of ["2002::1", "2002:0808:0808::1", "2001::1", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "64:ff9b:1::1", "64:ff9b:1:ffff::1", "fec0::1", "feff::1"]) {
      expect(isForbiddenAddress(bad), `${bad} must be forbidden`).toBe(true);
    }
  });
  it("the edges of the private ranges", () => {
    for (const bad of ["10.255.255.255", "172.31.255.255", "100.127.255.255", "192.168.255.255", "169.254.0.1", "0.255.255.255", "127.255.255.254", "224.0.0.1", "255.255.255.255", "198.19.255.255"]) {
      expect(isForbiddenAddress(bad), `${bad} must be forbidden`).toBe(true);
    }
    for (const ok of ["11.0.0.1", "172.32.0.1", "172.15.255.255", "100.128.0.1", "100.63.255.255", "192.169.0.1", "169.255.0.1", "126.255.255.255", "128.0.0.1", "223.255.255.255"]) {
      expect(isForbiddenAddress(ok), `${ok} must be allowed`).toBe(false);
    }
  });
  it("allows the public addresses", () => {
    for (const ok of ["2001:4860:4860::8888", "2003::1", "2001:1::1", "64:ff9b::808:808", "2606:4700:4700::1111", "8.8.8.8", "1.1.1.1"]) {
      expect(isForbiddenAddress(ok), `${ok} must be allowed`).toBe(false);
    }
  });
  it("refuses what is not an address", () => {
    expect(isForbiddenAddress("example.com")).toBe(true);
  });
});

describe("ExactAddress", () => {
  const URL_A = "https://example.org/a";
  it("sameSearchAddress compares as strings or as addresses without the fragment", () => {
    expect(sameSearchAddress(URL_A, URL_A)).toBe(true);
    expect(sameSearchAddress(URL_A, `${URL_A}#x`)).toBe(true);
    expect(sameSearchAddress(`${URL_A}#y`, `${URL_A}#x`)).toBe(true);
    expect(sameSearchAddress(URL_A, `${URL_A}/`)).toBe(false);
    expect(sameSearchAddress(URL_A, "https://example.org/b")).toBe(false);
    expect(sameSearchAddress("not a url", "not a url")).toBe(true);
    expect(sameSearchAddress("not a url", "other")).toBe(false);
  });
  it("an address not in the list is refused and the transport is not called", async () => {
    const r = await rig(textPage("x"), { allowedList: ["https://example.org/other"] });
    const res = await r.open(URL_A);
    expect(res).toEqual({ ok: false, error: "Open only an address a search in this run returned. A link on a page is not one: search for it." });
    expect(r.transportCalls).toEqual([]);
    expect(r.lookupCalls).toEqual([]);
  });
  it("null from the list is refused", async () => {
    const r = await rig(textPage("x"));
    const res = await r.open(URL_A, { allowed: async () => null });
    expect(res).toEqual({ ok: false, error: "No search result list could be read, so no page was opened. Search first." });
    expect(r.transportCalls).toEqual([]);
  });
  it("a list that throws is refused", async () => {
    const r = await rig(textPage("x"));
    const res = await r.open(URL_A, { allowed: async () => { throw new Error("boom"); } });
    expect(res.ok).toBe(false);
    expect(res.error).toBe("No search result list could be read, so no page was opened. Search first.");
    const res2 = await r.open(URL_A, { allowed: () => { throw new Error("sync boom"); } });
    expect(res2.error).toBe("No search result list could be read, so no page was opened. Search first.");
    expect(r.transportCalls).toEqual([]);
  });
  it("a list that is not a list is refused", async () => {
    const r = await rig(textPage("x"));
    const res = await r.open(URL_A, { allowed: async () => "https://example.org/a" });
    expect(res.error).toBe("No search result list could be read, so no page was opened. Search first.");
  });
  it("a list that never answers is refused after allowedWaitMs", async () => {
    const r = await rig(textPage("x"));
    const t0 = Date.now();
    const res = await r.open(URL_A, { allowed: () => new Promise(() => {}), allowedWaitMs: 50 });
    expect(res.error).toBe("No search result list could be read, so no page was opened. Search first.");
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r.transportCalls).toEqual([]);
  });
  it("a list that answers after allowedWaitMs is too late", async () => {
    const r = await rig(textPage("x"));
    const res = await r.open(URL_A, { allowed: () => new Promise((resolve) => setTimeout(() => resolve([URL_A]), 400)), allowedWaitMs: 50 });
    expect(res.ok).toBe(false);
    expect(r.transportCalls).toEqual([]);
  });
  it("the same address with another fragment is allowed", async () => {
    const r = await rig(textPage("fine"), { allowedList: [`${URL_A}#one`] });
    const res = await r.open(`${URL_A}#two`);
    expect(res.ok).toBe(true);
  });
  it("a trailing slash makes it another address", async () => {
    const r = await rig(textPage("fine"), { allowedList: [`${URL_A}/`] });
    const res = await r.open(URL_A);
    expect(res.ok).toBe(false);
    expect(r.transportCalls).toEqual([]);
  });
});

describe("Rebind", () => {
  const URL_A = "https://example.org/a";
  it("refuses the whole name when one of its addresses is private", async () => {
    const r = await rig(textPage("x"), { table: { "example.org": [PUBLIC, "10.0.0.5"] } });
    const res = await r.open(URL_A);
    expect(res).toEqual({ ok: false, error: "That address points at this computer or its network, so it was not opened." });
    expect(r.transportCalls).toEqual([]);
  });
  it("refuses when the private address comes first or the list is empty", async () => {
    const r = await rig(textPage("x"), { table: { "example.org": ["127.0.0.1", PUBLIC] } });
    expect((await r.open(URL_A)).ok).toBe(false);
    const r2 = await rig(textPage("x"), { table: { "example.org": [] } });
    expect((await r2.open(URL_A)).ok).toBe(false);
    expect(r2.transportCalls).toEqual([]);
  });
  it("pins the first checked address and looks up once per hop", async () => {
    const r = await rig(textPage("x"), { table: { "example.org": (n) => (n === 1 ? [PUBLIC] : ["10.0.0.5"]) } });
    const res = await r.open(URL_A);
    expect(res.ok).toBe(true);
    expect(r.lookupCalls).toEqual(["example.org"]);
    expect(r.transportCalls.length).toBe(1);
    expect(r.transportCalls[0].address).toBe(PUBLIC);
    expect(r.transportCalls[0].family).toBe(4);
    expect(res.address).toBe(URL_A);
  });
  it("pins an IPv4 address before an IPv6 address when both are public", async () => {
    const r = await rig(textPage("x"), { table: { "example.org": ["2606:4700:4700::1111", "8.8.8.8"] } });
    expect((await r.open(URL_A)).ok).toBe(true);
    expect(r.transportCalls[0].address).toBe("8.8.8.8");
    expect(r.transportCalls[0].family).toBe(4);
  });
  it("pins the first address when there is only IPv6", async () => {
    const r = await rig(textPage("x"), { table: { "example.org": ["2606:4700:4700::1111", "2606:4700:4700::1001"] } });
    expect((await r.open(URL_A)).ok).toBe(true);
    expect(r.transportCalls[0].address).toBe("2606:4700:4700::1111");
    expect(r.transportCalls[0].family).toBe(6);
  });
  it("hands the transport the name, the port, the path and the protocol", async () => {
    const r = await rig(textPage("x"), { allowedList: ["http://example.org/a/b?c=1"] });
    expect((await r.open("http://example.org/a/b?c=1")).ok).toBe(true);
    const q = r.transportCalls[0];
    expect(q.protocol).toBe("http:");
    expect(q.host).toBe("example.org");
    expect(q.port).toBe(80);
    expect(q.path).toBe("/a/b?c=1");
    const r2 = await rig(textPage("x"));
    await r2.open(URL_A);
    expect(r2.transportCalls[0].protocol).toBe("https:");
    expect(r2.transportCalls[0].port).toBe(443);
  });
});

describe("pinnedLookup", () => {
  it("answers the list form when options.all is true", () => {
    const got = [];
    pinnedLookup("8.8.8.8", 4)("anything.example", { all: true }, (...args) => got.push(args));
    expect(got).toEqual([[null, [{ address: "8.8.8.8", family: 4 }]]]);
  });
  it("answers the single form otherwise", () => {
    const got = [];
    pinnedLookup("2606:4700:4700::1111", 6)("anything.example", {}, (...args) => got.push(args));
    pinnedLookup("2606:4700:4700::1111", 6)("anything.example", 4, (...args) => got.push(args));
    expect(got).toEqual([
      [null, "2606:4700:4700::1111", 6],
      [null, "2606:4700:4700::1111", 6],
    ]);
  });
});

describe("Redirect", () => {
  const START = "https://www.example.org/p0";
  const chain = (n, last = "ok") => (req, res) => {
    const i = Number(req.url.replace("/p", ""));
    if (i < n) {
      res.writeHead(302, { location: `https://www.example.org/p${i + 1}` });
      res.end("moved");
    } else {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end(last);
    }
  };
  const to = (location, status = 302) => (req, res) => {
    res.writeHead(status, { location });
    res.end();
  };
  it("refuses a redirect to a loopback address", async () => {
    const r = await rig(to("http://127.0.0.1/admin"));
    const res = await r.open(START);
    expect(res).toEqual({ ok: false, error: "That address points at this computer or its network, so it was not opened." });
    expect(r.transportCalls.length).toBe(1);
  });
  it("refuses a redirect to a .local name", async () => {
    const r = await rig(to("http://intranet.local/"));
    expect((await r.open(START)).ok).toBe(false);
    expect(r.transportCalls.length).toBe(1);
  });
  it("refuses a redirect to another scheme", async () => {
    const r = await rig(to("file:///etc/passwd"));
    expect((await r.open(START)).error).toBe("Only http and https pages can be opened.");
  });
  it("refuses a redirect to a public name whose lookup is private", async () => {
    const r = await rig(to("https://sneaky.example.net/x"), { table: { "sneaky.example.net": ["10.1.2.3"] } });
    const res = await r.open(START);
    expect(res.ok).toBe(false);
    expect(r.lookupCalls).toEqual(["www.example.org", "sneaky.example.net"]);
    expect(r.transportCalls.length).toBe(1);
  });
  it("refuses a redirect to a name that has a private address among its addresses", async () => {
    const r = await rig(to("https://sneaky.example.net/x"), { table: { "sneaky.example.net": [PUBLIC, "192.168.0.9"] } });
    expect((await r.open(START)).ok).toBe(false);
    expect(r.transportCalls.length).toBe(1);
  });
  it("refuses the fourth redirect in a row", async () => {
    const r = await rig(chain(4));
    const res = await r.open(START);
    expect(res).toEqual({ ok: false, error: "Too many redirects." });
    expect(r.transportCalls.length).toBe(4);
  });
  it("follows three redirects", async () => {
    const r = await rig(chain(3, "the end"));
    const res = await r.open(START);
    expect(res.ok).toBe(true);
    expect(res.text).toBe("the end");
    expect(r.transportCalls.length).toBe(4);
  });
  it("follows one public redirect: address is the final one, asked is the first", async () => {
    const r = await rig(chain(1, "final"));
    const res = await r.open(START);
    expect(res.ok).toBe(true);
    expect(res.address).toBe("https://www.example.org/p1");
    expect(res.asked).toBe(START);
  });
  it("follows each of 301, 302, 303, 307 and 308", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const r = await rig((req, res) => {
        if (req.url === "/p0") {
          res.writeHead(status, { location: "/p1#part" });
          res.end();
        } else {
          res.writeHead(200, { "content-type": "text/plain" });
          res.end("landed");
        }
      });
      const res = await r.open(START);
      expect(res.ok, `status ${status}`).toBe(true);
      expect(res.address).toBe("https://www.example.org/p1");
    }
  });
  it("a redirect target that is not in the allowed list is still followed", async () => {
    const r = await rig(chain(1, "other"), { allowedList: [START] });
    expect((await r.open(START)).ok).toBe(true);
  });
  it("a 3xx without a Location is an answer like any other non-2xx", async () => {
    const r = await rig((req, res) => {
      res.writeHead(302);
      res.end();
    });
    expect((await r.open(START)).error).toBe("The page answered 302.");
  });
  it("uses a new lookup and the same limits at every hop", async () => {
    const r = await rig(chain(2));
    const res = await r.open(START, { maxRedirects: 1 });
    expect(res.error).toBe("Too many redirects.");
    expect(r.lookupCalls.length).toBe(2);
  });
  it("refuses a redirect from an https page to an http address, with a plain reason", async () => {
    const r = await rig(to("http://www.example.net/plain"));
    const res = await r.open(START);
    expect(res).toEqual({ ok: false, error: "The page sent the reader from a secure address (https) to an unsecure one (http), so it was not followed." });
    expect(r.transportCalls.length).toBe(1);
  });
  it("still follows http to https and https to https", async () => {
    const up = await rig((req, res) => {
      if (req.url === "/p0") {
        res.writeHead(302, { location: "https://www.example.org/p1" });
        res.end();
      } else {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("secure");
      }
    });
    const res = await up.open("http://www.example.org/p0");
    expect(res.ok).toBe(true);
    expect(res.text).toBe("secure");
    expect(res.address).toBe("https://www.example.org/p1");
    const same = await rig(chain(1, "same"));
    expect((await same.open(START)).ok).toBe(true);
  });
});

describe("Status", () => {
  it("refuses a non-2xx answer", async () => {
    const r = await rig((req, res) => {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("nope");
    });
    expect(await r.open("https://www.example.org/x")).toEqual({ ok: false, error: "The page answered 404." });
  });
  it("accepts 200, 203 and 299 range answers", async () => {
    const r = await rig((req, res) => {
      res.writeHead(203, { "content-type": "text/plain" });
      res.end("fine");
    });
    expect((await r.open("https://www.example.org/x")).ok).toBe(true);
  });
});

describe("Size", () => {
  const URL_S = "https://www.example.org/big";
  it("refuses a 3 MB plain-text body", async () => {
    const r = await rig(textPage(Buffer.alloc(3 * 1024 * 1024, "a")));
    expect(await r.open(URL_S)).toEqual({ ok: false, error: "The page is larger than 2 MB." });
  });
  it("accepts a body just under the limit and refuses one just over", async () => {
    const r = await rig(textPage(Buffer.alloc(1000, "a")));
    expect((await r.open(URL_S, { maxBytes: 1000 })).ok).toBe(true);
    expect((await r.open(URL_S, { maxBytes: 999 })).ok).toBe(false);
  });
  it("refuses a small gzip body that unpacks to 100 MB, fast, without growing memory", async () => {
    const gz = zlib.gzipSync(Buffer.alloc(100 * 1024 * 1024));
    expect(gz.length).toBeLessThan(300 * 1024);
    const r = await rig((req, res) => {
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
      res.end(gz);
    });
    const base = process.memoryUsage();
    let peak = 0;
    const sampler = setInterval(() => {
      const m = process.memoryUsage();
      peak = Math.max(peak, m.arrayBuffers - base.arrayBuffers, m.rss - base.rss);
    }, 5);
    const t0 = Date.now();
    const res = await r.open(URL_S);
    clearInterval(sampler);
    expect(res).toEqual({ ok: false, error: "The page is larger than 2 MB." });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(peak).toBeLessThan(50 * 1024 * 1024);
  });
  it("counts the bytes after unpacking: a gzip body of 3 MB of text is refused though it is small", async () => {
    const gz = zlib.gzipSync(Buffer.alloc(3 * 1024 * 1024, "b"));
    const r = await rig((req, res) => {
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" });
      res.end(gz);
    });
    expect((await r.open(URL_S)).error).toBe("The page is larger than 2 MB.");
  });
  it("a server that sends headers and never ends is refused after timeoutMs", async () => {
    const r = await rig((req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.write("start");
    });
    const t0 = Date.now();
    const res = await r.open(URL_S, { timeoutMs: 300 });
    expect(res).toEqual({ ok: false, error: "The page did not answer within 0.3 seconds." });
    expect(Date.now() - t0).toBeLessThan(2500);
  });
  it("stops reading at once: the server sees its connection closed after the refusal", async () => {
    let closed = false;
    const r = await rig((req, res) => {
      res.writeHead(200, { "content-type": "text/plain" });
      res.on("close", () => {
        closed = true;
      });
      const chunk = Buffer.alloc(16 * 1024, "a");
      const pump = () => {
        while (!res.destroyed && res.write(chunk)) {
          /* write until the buffer is full */
        }
        if (!res.destroyed) res.once("drain", pump);
      };
      pump();
    });
    const res = await r.open(URL_S, { maxBytes: 100 * 1024 });
    expect(res.error).toBe("The page is larger than 0.1 MB.");
    for (let i = 0; i < 40 && !closed; i++) await new Promise((resolve) => setTimeout(resolve, 25));
    expect(closed).toBe(true);
  });
  it("a server that never sends headers is refused after timeoutMs", async () => {
    const r = await rig(() => {});
    const res = await r.open(URL_S, { timeoutMs: 200 });
    expect(res.error).toBe("The page did not answer within 0.2 seconds.");
    expect(r.transportCalls[0].signal.aborted).toBe(true);
  });
  it("a transport that ignores the signal is still cut off at timeoutMs", async () => {
    const res = await openPage(URL_S, {
      allowed: async () => [URL_S],
      lookupAll: fakeLookup(),
      transport: () => new Promise(() => {}),
      timeoutMs: 100,
    });
    expect(res.error).toBe("The page did not answer within 0.1 seconds.");
  });
  it("a normal page is ok", async () => {
    const r = await rig(textPage("A normal page."));
    const res = await r.open(URL_S);
    expect(res).toEqual({ ok: true, asked: URL_S, address: URL_S, dateRead: "2026-12-03", text: "A normal page.", truncated: false });
  });
  it("a transport that fails is a plain refusal", async () => {
    const res = await openPage(URL_S, {
      allowed: async () => [URL_S],
      lookupAll: fakeLookup(),
      transport: async () => {
        throw new Error("ECONNREFUSED");
      },
    });
    expect(res.ok).toBe(false);
    expect(res.error).toBe("The page could not be reached.");
  });
  it("a lookup that fails is a plain refusal", async () => {
    const res = await openPage(URL_S, {
      allowed: async () => [URL_S],
      lookupAll: async () => {
        throw new Error("ENOTFOUND");
      },
      transport: async () => {
        throw new Error("must not be called");
      },
    });
    expect(res.ok).toBe(false);
  });
});

describe("Encoding", () => {
  const URL_E = "https://www.example.org/e";
  const withEncoding = (encoding, body) => (req, res) => {
    res.writeHead(200, { "content-type": "text/plain", "content-encoding": encoding });
    res.end(body);
  };
  it("unpacks gzip, deflate and br", async () => {
    const text = "Packed words.";
    for (const [enc, body] of [
      ["gzip", zlib.gzipSync(text)],
      ["deflate", zlib.deflateSync(text)],
      ["br", zlib.brotliCompressSync(text)],
      ["GZIP", zlib.gzipSync(text)],
    ]) {
      const r = await rig(withEncoding(enc, body));
      const res = await r.open(URL_E);
      expect(res.ok, enc).toBe(true);
      expect(res.text).toBe(text);
    }
  });
  it("accepts identity", async () => {
    const r = await rig(withEncoding("identity", "plain"));
    expect((await r.open(URL_E)).text).toBe("plain");
  });
  it("refuses an encoding it does not know", async () => {
    const r = await rig(withEncoding("compress", "x"));
    expect(await r.open(URL_E)).toEqual({ ok: false, error: "The page uses an encoding that cannot be read." });
  });
  it("refuses a broken gzip body", async () => {
    const r = await rig(withEncoding("gzip", Buffer.from("this is not gzip")));
    expect((await r.open(URL_E)).ok).toBe(false);
  });
});

describe("ContentType", () => {
  const URL_C = "https://www.example.org/c";
  const typed = (type, body = "body") => textPage(body, type);
  it("refuses image/png", async () => {
    const r = await rig(typed("image/png"));
    expect(await r.open(URL_C)).toEqual({ ok: false, error: "Only text, HTML and JSON pages can be opened." });
  });
  it("refuses application/pdf, application/xml, application/octet-stream and a missing type", async () => {
    for (const t of ["application/pdf", "application/xml", "application/octet-stream", "text/css"]) {
      const r = await rig(typed(t));
      expect((await r.open(URL_C)).ok, t).toBe(false);
    }
    const r = await rig((req, res) => {
      res.writeHead(200);
      res.end("x");
    });
    expect((await r.open(URL_C)).ok).toBe(false);
  });
  it("accepts text/html, text/plain, application/xhtml+xml, application/json and application/ld+json", async () => {
    for (const t of ["text/html", "text/plain", "application/xhtml+xml", "application/json", "application/ld+json", "TEXT/HTML; charset=utf-8", "application/vnd.api+json"]) {
      const r = await rig(typed(t, "ok"));
      expect((await r.open(URL_C)).ok, t).toBe(true);
    }
  });
  it("decodes a latin1 page", async () => {
    const r = await rig(typed("text/html; charset=ISO-8859-1", Buffer.from("<p>café</p>", "latin1")));
    expect((await r.open(URL_C)).text).toBe("café");
  });
  it("decodes utf-8 by default and for an unknown charset", async () => {
    for (const t of ["text/plain", "text/plain; charset=utf-8", "text/plain; charset=klingon"]) {
      const r = await rig(typed(t, Buffer.from("café", "utf8")));
      expect((await r.open(URL_C)).text, t).toBe("café");
    }
  });
  it("leaves plain text and JSON as they are, with tags and entities", async () => {
    const r = await rig(typed("application/json", '{"a":"<b>&amp;</b>"}'));
    expect((await r.open(URL_C)).text).toBe('{"a":"<b>&amp;</b>"}');
    const r2 = await rig(typed("text/plain", "<b>&amp;</b>"));
    expect((await r2.open(URL_C)).text).toBe("<b>&amp;</b>");
  });
});

describe("Headers", () => {
  it("sends exactly three headers", async () => {
    const r = await rig(textPage("x"));
    await r.open("https://www.example.org/h");
    expect(r.transportCalls[0].headers).toEqual({
      "User-Agent": `gilb-connector-research/bridge`,
      Accept: "text/html, text/plain;q=0.9, application/json;q=0.8",
      "Accept-Encoding": "gzip, deflate, br",
    });
  });
  it("sends the same three headers on a redirect hop", async () => {
    const r = await rig((req, res) => {
      if (req.url === "/h") {
        res.writeHead(302, { location: "https://www.example.org/h2" });
        res.end();
      } else {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("x");
      }
    });
    await r.open("https://www.example.org/h");
    expect(r.transportCalls.length).toBe(2);
    expect(Object.keys(r.transportCalls[1].headers).sort()).toEqual(["Accept", "Accept-Encoding", "User-Agent"]);
  });
});

describe("HtmlText", () => {
  const URL_H = "https://www.example.org/t";
  const html = async (body, extra) => {
    const r = await rig(textPage(body, "text/html"));
    return r.open(URL_H, extra);
  };
  it("drops script, style, noscript, template and comments with their content", async () => {
    const res = await html(
      "<p>Keep</p><script>var secret=1;</script><STYLE type='x'>.a{}</STYLE><noscript>no js</noscript><template><b>tpl</b></template><!-- hidden --><p>Also</p>",
    );
    expect(res.text).toBe("Keep\nAlso");
  });
  it("drops a comment that holds a tag", async () => {
    expect((await html("<p>Keep</p><!-- <b>hidden</b> --><p>Also</p>")).text).toBe("Keep\nAlso");
  });
  it("drops an unclosed script to the end", async () => {
    expect((await html("<p>Keep</p><script>var x = 1;")).text).toBe("Keep");
  });
  it("decodes the named and numeric entities once", async () => {
    const res = await html("<p>Fish &amp; chips &lt;3 &gt; &quot;q&quot; it&#39;s&nbsp;fine &#65;&#x42; &amp;lt; &#1114112;</p>");
    expect(res.text).toBe('Fish & chips <3 > "q" it\'s fine AB &lt; �');
  });
  it("turns br, p, div, li, headings and tr ends into newlines and drops other tags", async () => {
    const res = await html("<h1>Title</h1><div>one<br>two<br/>three</div><ul><li>a</li><li>b</li></ul><table><tr><td>x</td><td>y</td></tr></table><span>end</span>");
    expect(res.text).toBe("Title\none\ntwo\nthree\na\nb\nxy\nend");
  });
  it("collapses spaces and tabs and three or more newlines, and trims", async () => {
    const res = await html("  <p>a  \t b</p><p></p><p></p><p></p><p>c</p>  ");
    expect(res.text).toBe("a b\n\nc");
  });
  it("keeps a lone less-than sign in text", async () => {
    expect((await html("<p>1 < 2 and 3 > 2</p>")).text).toBe("1 < 2 and 3 > 2");
  });
  it("cuts at maxChars and says so; exactly maxChars is not truncated", async () => {
    const r = await rig(textPage("a".repeat(50000)));
    const res = await r.open(URL_H);
    expect(res.text.length).toBe(40000);
    expect(res.truncated).toBe(true);
    const r2 = await rig(textPage("a".repeat(40000)));
    const res2 = await r2.open(URL_H);
    expect(res2.text.length).toBe(40000);
    expect(res2.truncated).toBe(false);
    const res3 = await r2.open(URL_H, { maxChars: 10 });
    expect(res3.text).toBe("a".repeat(10));
    expect(res3.truncated).toBe(true);
  });
  it("does not leave half a character at the cut", async () => {
    const r = await rig(textPage("ab\u{1F600}cd"));
    const res = await r.open(URL_H, { maxChars: 3 });
    expect(res.text).toBe("ab");
    expect(res.truncated).toBe(true);
  });
  it("dateRead is the UTC day", async () => {
    const r = await rig(textPage("x"));
    const res = await r.open(URL_H, { now: () => new Date("2026-01-02T23:59:59-05:00") });
    expect(res.dateRead).toBe("2026-01-03");
  });
});

describe("PageStore", () => {
  const A = "https://www.example.org/a";
  it("PAGES_PER_RUN is 20", () => expect(PAGES_PER_RUN).toBe(20));
  it("the 21st open is refused with no transport call", async () => {
    const r = await rig(textPage("x"));
    const store = new PageStore();
    for (let i = 0; i < PAGES_PER_RUN; i++) store.record({ asked: `https://p.example/${i}`, address: `https://p.example/${i}`, dateRead: "2026-12-03", text: "t" });
    expect(store.count).toBe(20);
    expect(store.full).toBe(true);
    const res = await openPageInRun(A, store, { allowed: async () => [A], lookupAll: r.lookupAll, transport: r.transport });
    expect(res).toEqual({ ok: false, error: "This run has opened 20 pages, the most it may." });
    expect(r.transportCalls).toEqual([]);
    expect(r.lookupCalls).toEqual([]);
    expect(store.count).toBe(20);
  });
  it("the 20th open is allowed", async () => {
    const r = await rig(textPage("x"));
    const store = new PageStore();
    for (let i = 0; i < PAGES_PER_RUN - 1; i++) store.record({ asked: `https://p.example/${i}`, address: `https://p.example/${i}`, dateRead: "d", text: "t" });
    expect(store.full).toBe(false);
    const res = await openPageInRun(A, store, { allowed: async () => [A], lookupAll: r.lookupAll, transport: r.transport });
    expect(res.ok).toBe(true);
    expect(store.count).toBe(20);
  });
  it("records an ok page and finds it by asked and by final address; a refusal is not recorded", async () => {
    const r = await rig((req, res) => {
      if (req.url === "/a") {
        res.writeHead(302, { location: "https://www.example.org/final" });
        res.end();
      } else {
        res.writeHead(200, { "content-type": "text/plain" });
        res.end("final text");
      }
    });
    const store = new PageStore();
    const deps = { allowed: async () => [A], lookupAll: r.lookupAll, transport: r.transport, now: () => new Date("2026-12-03T10:00:00Z") };
    const res = await openPageInRun(A, store, deps);
    expect(res.ok).toBe(true);
    expect(store.count).toBe(1);
    const byAsked = store.find(A);
    const byFinal = store.find("https://www.example.org/final#frag");
    expect(byAsked).toEqual({ asked: A, address: "https://www.example.org/final", dateRead: "2026-12-03", text: "final text" });
    expect(byFinal).toBe(byAsked);
    expect(store.find("https://www.example.org/other")).toBeUndefined();
    const bad = await openPageInRun("https://www.example.org/zzz", store, deps);
    expect(bad.ok).toBe(false);
    expect(store.count).toBe(1);
  });
});

describe("HtmlText.Linear", () => {
  // Each body is exactly 2 MiB, the most a page may be. A scanner that backtracks over the whole text from every "<" would freeze here.
  const MIB2 = 2 * 1024 * 1024;
  const bodies = {
    "<a": "<a".repeat(MIB2 / 2),
    "<script ": "<script ".repeat(MIB2 / 8),
    "<!--": "<!--".repeat(MIB2 / 4),
    "</": "</".repeat(MIB2 / 2),
  };
  for (const [name, body] of Object.entries(bodies)) {
    it(`converts 2 MB of ${JSON.stringify(name)} repeated in under 500 ms`, () => {
      expect(body.length).toBe(MIB2);
      const t0 = performance.now();
      pageHtmlToText(body);
      expect(performance.now() - t0).toBeLessThan(500);
    });
  }
  it("opens a 2 MB page of <a repeated end to end within 1 s", async () => {
    const r = await rig(textPage(bodies["<a"], "text/html"));
    const t0 = performance.now();
    const res = await r.open("https://www.example.org/t");
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(res.ok).toBe(true);
  });
});

describe("HtmlText.Scanner", () => {
  it("a tag with no closing > drops the rest of the text", () => {
    expect(pageHtmlToText("keep <b>this</b> <a href=x and more")).toBe("keep this");
  });
  it("an unclosed comment drops the rest", () => {
    expect(pageHtmlToText("keep<!-- never closed <b>x</b>")).toBe("keep");
  });
  it("an unclosed raw-text element drops the rest, and a start tag with no > does too", () => {
    expect(pageHtmlToText("keep<style>a{}")).toBe("keep");
    expect(pageHtmlToText("keep<script src=x")).toBe("keep");
  });
  it("the close tag of a raw-text element matches in any case, with spaces, and only its own name", () => {
    expect(pageHtmlToText("a<SCRIPT>x</style></Script  >b")).toBe("ab");
    expect(pageHtmlToText("a<script>x</scripty>y</script>b")).toBe("ab");
  });
  it("each raw-text element closes with its own tag in any case and with spaces before the >", () => {
    for (const name of ["script", "style", "noscript", "template"]) {
      expect(pageHtmlToText(`a<${name}>x</${name.toUpperCase()}  \t>b`)).toBe("ab");
      expect(pageHtmlToText(`a<${name}>x</${name}>b`)).toBe("ab");
    }
  });
  it("a name that only starts like a raw-text element is an ordinary tag", () => {
    expect(pageHtmlToText("a<scripts>b</scripts>c")).toBe("abc");
  });
  it("a less-than sign not followed by a letter, slash, bang or question mark stays text", () => {
    expect(pageHtmlToText("1 < 2 <3 <= <")).toBe("1 < 2 <3 <= <");
  });
  it("a less-than sign at the very end stays text", () => {
    expect(pageHtmlToText("a <")).toBe("a <");
  });
  it("br with slash or spaces and the listed close tags become newlines; br with attributes does not", () => {
    expect(pageHtmlToText("a<br >b<BR/>c<br />d<br class=x>e")).toBe("a\nb\nc\nd" + "e");
    expect(pageHtmlToText("a</p >b</H3>c</tr>d</span>e</section>f")).toBe("a\nb\nc\ndef");
  });
  it("an open block tag gives no newline", () => {
    expect(pageHtmlToText("a<p>b<div>c<li>d")).toBe("abcd");
  });
  it("comments and doctype and processing instructions are dropped", () => {
    expect(pageHtmlToText("<!DOCTYPE html><?xml v?>a<!---->b<!-- x -->c")).toBe("abc");
  });
});

describe("The bridge's own port (47821)", () => {
  it("refuses the bridge's own address by number and by name", () => {
    // refused by the port rule (only 80 and 443), and the same addresses on port 80 are refused as local
    for (const url of ["http://127.0.0.1:47821/v1/hello", "http://localhost:47821/"]) {
      const r = checkPageAddress(url);
      expect("error" in r).toBe(true);
    }
    expect(checkPageAddress("http://127.0.0.1/v1/hello")).toEqual({ error: "That address points at this computer or its network, so it was not opened." });
    expect(checkPageAddress("http://localhost/")).toEqual({ error: "That address points at this computer or its network, so it was not opened." });
  });
  it("refuses a public-looking name that resolves to 127.0.0.1, before any connection", async () => {
    const r = await rig(textPage("x"), { table: { "www.example.org": ["127.0.0.1"] } });
    const res = await r.open("https://www.example.org/bridge");
    expect(res).toEqual({ ok: false, error: "That address points at this computer or its network, so it was not opened." });
    expect(r.transportCalls).toEqual([]);
  });
});
