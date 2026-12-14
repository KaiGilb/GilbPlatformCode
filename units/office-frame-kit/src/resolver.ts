// The resolver: the only way a viewer inside a sealed frame gets a Worker or a file. The frame has no address to load from (its CSP closes every one),
// so a viewer library that makes its own Workers and fetches its own wasm would fail. This answers those two things from bytes the app sent:
//   - `fetch`: only the addresses of files on THIS viewer's fixed asset list (made here from the bytes the app sent with `start`) are fetched; every other address is refused.
//   - `Worker`: only code the library itself just made as a blob (its own inline worker, recorded when the Blob is made) runs, and it runs as a classic worker
//     (a module worker made from a blob is refused by Chromium in a sealed frame); a data: address, a file name or any other address is refused.
//     The worker code gets a first line that closes fetch to the same list (and XHR, WebSocket, EventSource, importScripts).
// Everything else that could reach out (XHR, WebSocket, EventSource, sendBeacon) is refused in the viewer's own window too. The CSP stays as it is:
// this is the second wall, not the first.
// It must run before the library's own code is evaluated (the library makes an inline-worker Blob when it loads), so word.ts imports ./shim first.

type AnyFn = (...args: never[]) => unknown;
export type ResolverScope = {
  fetch?: AnyFn;
  Worker?: unknown;
  Blob: { new (parts?: unknown[], opts?: { type?: string }): unknown };
  URL: { createObjectURL: (b: unknown) => string; revokeObjectURL: (u: string) => void };
  XMLHttpRequest?: unknown;
  WebSocket?: unknown;
  EventSource?: unknown;
  navigator?: { sendBeacon?: unknown };
};

export type Resolver = {
  /** Put one of the viewer's fixed files on the list; returns the address the library can fetch it from. */
  allow(name: string, bytes: ArrayBuffer, type?: string): string;
  /** The addresses on the list now. */
  allowed(): string[];
};

const MODULE_ONLY_LINE = "URL.revokeObjectURL(import.meta.url);";
const REFUSED = "address refused";

/** Source of the first lines of a worker's code: fetch only for the listed addresses, and nothing else that reaches out. */
export function workerPrologue(allowed: string[]): string {
  return (
    "(function(){var ok=" + JSON.stringify(allowed) + ";var f=self.fetch;" +
    "self.fetch=function(i,o){var u=typeof i==='string'?i:(i&&i.url)||String(i);if(ok.indexOf(u)<0)return Promise.reject(new TypeError('" + REFUSED + "'));return f.call(self,i,o)};" +
    "['XMLHttpRequest','WebSocket','EventSource','importScripts','WebTransport'].forEach(function(n){try{Object.defineProperty(self,n,{value:undefined,writable:false,configurable:false})}catch(e){}});" +
    "})();\n"
  );
}

type Real = {
  Blob: ResolverScope["Blob"];
  create: (b: unknown) => string;
  revoke: (u: string) => void;
};

/** Every blob made from strings only is remembered by its address (the viewer library's own inline worker is such a blob). Returns the text by address. */
function recordBlobs(scope: ResolverScope, real: Real): Map<string, string> {
  /** Text of every blob made from strings only, by the blob object, then by address. */
  const textOf = new WeakMap<object, string>();
  const codeOf = new Map<string, string>();
  scope.Blob = class RecordingBlob extends (real.Blob as unknown as new (p?: unknown[], o?: unknown) => object) {
    constructor(parts?: unknown[], opts?: { type?: string }) {
      super(parts, opts);
      if (Array.isArray(parts) && parts.length > 0 && parts.every((p) => typeof p === "string")) textOf.set(this, parts.join(""));
    }
  } as unknown as ResolverScope["Blob"];
  scope.URL.createObjectURL = (b: unknown) => {
    const url = real.create(b);
    const text = typeof b === "object" && b !== null ? textOf.get(b) : undefined;
    if (text !== undefined) codeOf.set(url, text);
    return url;
  };
  scope.URL.revokeObjectURL = (u: string) => {
    codeOf.delete(u);
    real.revoke(u);
  };
  return codeOf;
}

/** fetch answers only the addresses on the list. */
function guardFetch(scope: ResolverScope, list: Set<string>): void {
  const realFetch = scope.fetch as ((i: unknown, o?: unknown) => Promise<unknown>) | undefined;
  if (!realFetch) return;
  scope.fetch = ((input: unknown, init?: unknown) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : (input as { url?: string } | null)?.url;
    if (typeof url !== "string" || !list.has(url)) return Promise.reject(new TypeError(REFUSED));
    return realFetch(input, init);
  }) as unknown as AnyFn;
}

/** Worker runs only code the library itself just made as a blob, as a classic worker with the prologue first. */
function guardWorker(scope: ResolverScope, real: Real, list: Set<string>, codeOf: Map<string, string>): void {
  const RealWorker = scope.Worker as (new (url: string, opts?: Record<string, unknown>) => unknown) | undefined;
  if (!RealWorker) return;
  const Real = RealWorker;
  scope.Worker = class RefusingWorker {
    constructor(url: unknown, opts?: Record<string, unknown>) {
      const code = typeof url === "string" || url instanceof URL ? codeOf.get(String(url)) : undefined;
      if (code === undefined) throw new DOMException(REFUSED, "SecurityError");
      const classic = code.startsWith(MODULE_ONLY_LINE) ? code.slice(MODULE_ONLY_LINE.length) : code;
      const blob = new real.Blob([workerPrologue([...list]), classic], { type: "text/javascript" });
      const made = real.create(blob);
      const name = typeof opts?.name === "string" ? { name: opts.name } : undefined;
      const w = new Real(made, name);
      // The classic worker has read its code by the time it runs; the address is not needed after.
      setTimeout(() => real.revoke(made), 30_000);
      // A constructor that returns an object gives that object: the caller gets the real Worker.
      return w as never;
    }
  } as unknown;
}

/** What else could reach out from the viewer's own window. */
function refuseReachOut(scope: ResolverScope): void {
  const refuseClass = (name: "XMLHttpRequest" | "WebSocket" | "EventSource") => {
    if (scope[name] === undefined) return;
    scope[name] = class {
      constructor() {
        throw new DOMException(REFUSED, "SecurityError");
      }
    };
  };
  refuseClass("XMLHttpRequest");
  refuseClass("WebSocket");
  refuseClass("EventSource");
  if (scope.navigator && "sendBeacon" in scope.navigator) {
    try {
      scope.navigator.sendBeacon = () => false;
    } catch {
      /* read-only here */
    }
  }
}

export function createResolver(scope: ResolverScope): Resolver {
  const real: Real = { Blob: scope.Blob, create: scope.URL.createObjectURL.bind(scope.URL), revoke: scope.URL.revokeObjectURL.bind(scope.URL) };
  const list = new Set<string>();
  const codeOf = recordBlobs(scope, real);
  guardFetch(scope, list);
  guardWorker(scope, real, list, codeOf);
  refuseReachOut(scope);
  return {
    allow(name, bytes, type) {
      const t = type ?? (name.endsWith(".wasm") ? "application/wasm" : "application/octet-stream");
      const url = real.create(new real.Blob([bytes], { type: t }));
      list.add(url);
      return url;
    },
    allowed: () => [...list],
  };
}
