import { describe, expect, it, vi } from "vitest";
import { createResolver, workerPrologue, type ResolverScope } from "./resolver";

/** A window made of fakes: a Blob that keeps its parts, an address maker, a fetch and a Worker that record what they were given. */
function fakeScope() {
  const made = new Map<string, unknown>();
  let n = 0;
  class FakeBlob {
    parts: unknown[];
    opts: { type?: string };
    constructor(parts: unknown[] = [], opts: { type?: string } = {}) {
      this.parts = parts;
      this.opts = opts;
    }
  }
  const fetched: string[] = [];
  const workers: { url: string; opts: unknown }[] = [];
  class FakeWorker {
    url: string;
    opts?: unknown;
    constructor(url: string, opts?: unknown) {
      this.url = url;
      this.opts = opts;
      workers.push({ url, opts });
    }
  }
  const scope = {
    fetch: vi.fn(async (i: unknown) => {
      fetched.push(String(i));
      return "ok";
    }),
    Worker: FakeWorker,
    Blob: FakeBlob,
    URL: {
      createObjectURL: (b: unknown) => {
        const u = `blob:null/${++n}`;
        made.set(u, b);
        return u;
      },
      revokeObjectURL: (u: string) => void made.delete(u),
    },
    XMLHttpRequest: class {},
    WebSocket: class {},
    EventSource: class {},
    navigator: { sendBeacon: () => true },
  };
  return { scope: scope as unknown as ResolverScope & Record<string, never>, s: scope, made, fetched, workers };
}

describe("resolver", () => {
  it("fetches only an address on the list; any other address is refused and never reaches the real fetch", async () => {
    const { scope, s, fetched } = fakeScope();
    const r = createResolver(scope);
    const wasm = r.allow("docx_parser_bg.wasm", new ArrayBuffer(8));
    await expect((s.fetch as unknown as (u: string) => Promise<string>)(wasm)).resolves.toBe("ok");
    for (const bad of ["https://evil.example/x.wasm", "docx_parser_bg.wasm", "blob:null/999", "data:text/plain,hi", "/etc/passwd", ""]) {
      await expect((s.fetch as unknown as (u: string) => Promise<string>)(bad)).rejects.toThrow("address refused");
    }
    expect(fetched).toEqual([wasm]);
  });

  it("refuses a Request or URL object that is not on the list too", async () => {
    const { scope, s } = fakeScope();
    createResolver(scope);
    await expect((s.fetch as unknown as (u: unknown) => Promise<string>)(new URL("https://evil.example/"))).rejects.toThrow("address refused");
    await expect((s.fetch as unknown as (u: unknown) => Promise<string>)({ url: "https://evil.example/" })).rejects.toThrow("address refused");
    await expect((s.fetch as unknown as (u: unknown) => Promise<string>)(undefined)).rejects.toThrow("address refused");
  });

  it("runs a worker only from code the library made as a blob, as a classic worker without the module-only line", () => {
    const { scope, s, made, workers } = fakeScope();
    const r = createResolver(scope);
    const wasm = r.allow("docx_parser_bg.wasm", new ArrayBuffer(8));
    const B = s.Blob as unknown as new (p: unknown[], o?: unknown) => object;
    const blob = new B(["URL.revokeObjectURL(import.meta.url);", "var x=1;"], { type: "text/javascript" });
    const url = s.URL.createObjectURL(blob);
    const W = s.Worker as unknown as new (u: string, o?: unknown) => { url: string; opts: unknown };
    const w = new W(url, { type: "module", name: "docx" });
    expect(workers).toHaveLength(1);
    // The real Worker was made from a NEW blob address, with no type: module option, and only the name.
    expect(w.url).not.toBe(url);
    expect(workers[0]!.opts).toEqual({ name: "docx" });
    const code = ((made.get(w.url) as { parts: string[] }).parts).join("");
    expect(code.startsWith(workerPrologue([wasm]))).toBe(true);
    expect(code.endsWith("var x=1;")).toBe(true);
    expect(code).not.toContain("import.meta");
  });

  it("refuses a worker from a data: address, a file name, a blob it did not see made from code, or anything else", () => {
    const { scope, s, workers } = fakeScope();
    const r = createResolver(scope);
    const wasm = r.allow("w.wasm", new ArrayBuffer(8));
    const W = s.Worker as unknown as new (u: unknown, o?: unknown) => unknown;
    const B = s.Blob as unknown as new (p: unknown[]) => object;
    const bytesBlob = s.URL.createObjectURL(new B([new Uint8Array(4)]));
    for (const bad of ["data:text/javascript,1", "https://evil.example/w.js", "viewer-worker.js", wasm, bytesBlob, "blob:null/none", undefined, 7]) {
      expect(() => new W(bad)).toThrow(/address refused/);
    }
    expect(workers).toHaveLength(0);
  });

  it("forgets a blob's code when it is revoked", () => {
    const { scope, s } = fakeScope();
    createResolver(scope);
    const B = s.Blob as unknown as new (p: unknown[]) => object;
    const url = s.URL.createObjectURL(new B(["1"]));
    s.URL.revokeObjectURL(url);
    const W = s.Worker as unknown as new (u: unknown) => unknown;
    expect(() => new W(url)).toThrow(/address refused/);
  });

  it("closes XHR, WebSocket, EventSource and sendBeacon", () => {
    const { scope, s } = fakeScope();
    createResolver(scope);
    for (const n of ["XMLHttpRequest", "WebSocket", "EventSource"] as const) {
      const C = s[n] as unknown as new () => unknown;
      expect(() => new C()).toThrow(/address refused/);
    }
    expect((s.navigator.sendBeacon as () => boolean)()).toBe(false);
  });

  it("gives a worker a prologue that closes fetch to the listed addresses", () => {
    const text = workerPrologue(["blob:null/1"]);
    expect(text).toContain('["blob:null/1"]');
    const run = new Function("self", text + "return self;");
    const calls: string[] = [];
    const self: Record<string, unknown> = { fetch: (i: string) => (calls.push(i), Promise.resolve("ok")) };
    run(self);
    return Promise.all([
      expect((self.fetch as (u: string) => Promise<string>)("blob:null/1")).resolves.toBe("ok"),
      expect((self.fetch as (u: string) => Promise<string>)("https://evil.example/")).rejects.toThrow("address refused"),
    ]).then(() => {
      expect(calls).toEqual(["blob:null/1"]);
      expect(self.XMLHttpRequest).toBeUndefined();
    });
  });
});
