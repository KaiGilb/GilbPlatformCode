// What the Word and the PowerPoint viewers share: both are silurus "scroll viewers" (all pages or slides under each other, drawn on canvas). This runs the frame
// for either, given a `ScrollSpec` that names the few things that differ (the library's class and options, the words of the state, how to scroll to one).
// Nothing in a file runs; an outside link never navigates the frame (window.open is the app's `link` message); the library's own Worker and fetch are
// answered by the resolver (./resolver.ts), which refuses every other address.
import { resolver } from "./shim";
import { prepass } from "./prepass";
import { cappedFit, classifyOfficeError, nextZoom, STATE_EVERY_MS, type OfficeHost } from "./host";

type Match = { matchIndex: number } | null | undefined;
/** What the shared code asks of a silurus scroll viewer. */
export type ScrollViewer = {
  fitWidth(): void;
  getScale(): number;
  setScale(s: number): void;
  findText(query: string, o: { caseSensitive: boolean }): Promise<readonly unknown[]>;
  findNext(): Promise<Match>;
  findPrev(): Promise<Match>;
  clearFind(): void;
};
export type ViewerHandlers = { onVisible: (top: number, total: number) => void; onScale: (s: number) => void; onError: (e: unknown) => void };
export type ScrollSpec<V extends ScrollViewer> = {
  css: string;
  mountId: string;
  wasmName: string;
  /** The words of the state sent to the app and of the command that scrolls: "page" or "slide". */
  noun: "page" | "slide";
  make: (mount: HTMLElement, wasmUrl: string, h: ViewerHandlers) => V;
  load: (v: V, data: ArrayBuffer) => Promise<void>;
  /** The count the state shows (it grows while a Word file is laid out). */
  count: (v: V) => number;
  scrollTo: (v: V, index: number) => void;
};

type Ctx<V extends ScrollViewer> = {
  host: OfficeHost;
  spec: ScrollSpec<V>;
  mount: HTMLElement;
  v: V;
  shown: boolean;
  fit: boolean;
  matches: { current: number; total: number } | null;
  at: number;
  total: number;
  scale: number;
  stateTimer: ReturnType<typeof setTimeout> | null;
  findGen: number;
  lastQuery: string;
};

function currentState<V extends ScrollViewer>(c: Ctx<V>): Record<string, number> {
  const noun = c.spec.noun;
  const s: Record<string, number> = {
    [noun]: Math.max(1, c.at),
    [`${noun}s`]: Math.max(c.total, c.v ? c.spec.count(c.v) : 0),
    scale: Math.round(c.scale * 1000) / 1000,
  };
  if (c.matches) {
    s.matches = c.matches.total;
    s.match = c.matches.current;
  }
  return s;
}

function scheduleState<V extends ScrollViewer>(c: Ctx<V>): void {
  if (c.stateTimer !== null) return;
  c.stateTimer = setTimeout(() => {
    c.stateTimer = null;
    if (c.shown) c.host.send({ type: "state", state: currentState(c) });
  }, STATE_EVERY_MS);
}

function applyFit<V extends ScrollViewer>(c: Ctx<V>): void {
  c.v.fitWidth();
  const s = c.v.getScale();
  if (s > cappedFit(s)) c.v.setScale(cappedFit(s));
}

function stepZoom<V extends ScrollViewer>(c: Ctx<V>, dir: number): void {
  c.fit = false;
  const next = nextZoom(c.v.getScale(), dir);
  if (next !== undefined) c.v.setScale(next);
}

/** A canvas of page size that has been painted (the first page is not shown before). */
function painted(mount: HTMLElement): boolean {
  for (const cv of Array.from(mount.querySelectorAll("canvas"))) {
    if (cv.width < 50) continue;
    try {
      const ctx = cv.getContext("2d");
      if (!ctx) return true;
      const d = ctx.getImageData(0, 0, cv.width, Math.min(cv.height, 200)).data;
      for (let k = 3; k < d.length; k += 28) if (d[k] !== 0) return true;
    } catch {
      return true;
    }
  }
  return false;
}

async function waitPainted(mount: HTMLElement): Promise<void> {
  const t0 = performance.now();
  while (!painted(mount) && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

// ---------- find ----------
async function find<V extends ScrollViewer>(c: Ctx<V>, query: string): Promise<void> {
  const gen = ++c.findGen;
  try {
    const list = await c.v.findText(query, { caseSensitive: false });
    if (gen !== c.findGen) return;
    c.matches = { total: list.length, current: 0 };
    if (list.length > 0) {
      const first = await c.v.findNext();
      if (gen !== c.findGen) return;
      c.matches.current = (first?.matchIndex ?? 0) + 1;
    }
  } catch {
    if (gen === c.findGen) c.matches = { total: 0, current: 0 };
  }
  scheduleState(c);
}

async function stepMatch<V extends ScrollViewer>(c: Ctx<V>, dir: 1 | -1): Promise<void> {
  if (!c.matches || c.matches.total === 0) return;
  const gen = ++c.findGen;
  try {
    const m = dir > 0 ? await c.v.findNext() : await c.v.findPrev();
    if (gen !== c.findGen) return;
    if (m) c.matches.current = m.matchIndex + 1;
  } catch {
    /* the match stays as it was */
  }
  scheduleState(c);
}

function closeFind<V extends ScrollViewer>(c: Ctx<V>): void {
  c.findGen++;
  c.lastQuery = "";
  c.matches = null;
  c.v.clearFind();
  scheduleState(c);
}

function startFind<V extends ScrollViewer>(c: Ctx<V>, value: unknown): void {
  c.lastQuery = typeof value === "string" ? value.slice(0, 200) : "";
  if (c.lastQuery === "") closeFind(c);
  else void find(c, c.lastQuery);
}

// ---------- commands, keys, links ----------
function onCommand<V extends ScrollViewer>(c: Ctx<V>, name: string, value: number | string | boolean | undefined): void {
  switch (name) {
    case c.spec.noun:
      if (typeof value === "number" && Number.isFinite(value)) c.spec.scrollTo(c.v, Math.trunc(value) - 1);
      return;
    case "zoom":
      if (typeof value === "number") stepZoom(c, value);
      return;
    case "fit":
      c.fit = true;
      applyFit(c);
      return;
    case "find":
      startFind(c, value);
      return;
    case "findNext":
    case "findPrev":
      if (c.lastQuery) void stepMatch(c, name === "findPrev" ? -1 : 1);
      return;
    case "findClose":
      closeFind(c);
      return;
  }
}

function onKey<V extends ScrollViewer>(c: Ctx<V>, e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && (e.key === "f" || e.key === "F")) {
    e.preventDefault();
    c.host.send({ type: "wantFind" });
  } else if (mod && (e.key === "+" || e.key === "=")) {
    e.preventDefault();
    stepZoom(c, 1);
  } else if (mod && (e.key === "-" || e.key === "_")) {
    e.preventDefault();
    stepZoom(c, -1);
  } else if (mod && e.key === "0") {
    e.preventDefault();
    c.fit = true;
    applyFit(c);
  }
}

/** No link ever navigates the frame (a stray anchor, if there is one). The Excel viewer uses it too. */
export function guardLinkClick(host: OfficeHost, e: MouseEvent): void {
  const a = (e.target as Element | null)?.closest?.("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") ?? "";
  if (href && !href.startsWith("#")) host.send({ type: "link", url: a.href || href });
}

function wireUp<V extends ScrollViewer>(c: Ctx<V>, doc: Document): void {
  new ResizeObserver(() => {
    if (c.fit) applyFit(c);
  }).observe(c.mount);
  c.host.onCmd((name, value) => onCommand(c, name, value));
  doc.addEventListener("keydown", (e) => onKey(c, e));
  doc.addEventListener("click", (e) => guardLinkClick(c.host, e), true);
}

// ---------- start ----------
/** The place for the viewer: our style, the wasm made fetchable, window.open turned into the app's `link`, an empty mount. */
function prepare(host: OfficeHost, spec: { css: string; mountId: string; wasmName: string }): { mount: HTMLElement; wasmUrl: string } | null {
  const doc = host.root.ownerDocument;
  const style = doc.createElement("style");
  style.textContent = spec.css;
  doc.head.appendChild(style);
  const wasm = host.assets[spec.wasmName];
  if (!wasm) return null;
  const wasmUrl = resolver.allow(spec.wasmName, wasm);
  window.open = ((url?: string | URL) => {
    if (url !== undefined && String(url) !== "") host.send({ type: "link", url: String(url) });
    return null;
  }) as typeof window.open;
  host.root.textContent = "";
  const mount = doc.createElement("div");
  mount.id = spec.mountId;
  host.root.appendChild(mount);
  return { mount, wasmUrl };
}

/** Reads the file and gives it to the viewer; false when it said why not (the error has gone to the app). */
async function openFile<V extends ScrollViewer>(c: Ctx<V>, fail: (e: unknown) => void): Promise<boolean> {
  try {
    const { data, tooBig } = prepass(c.host.file);
    if (tooBig) {
      c.host.send({ type: "error", code: "too-big" });
      return false;
    }
    await c.spec.load(c.v, data);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

export async function runScrollFrame<V extends ScrollViewer>(host: OfficeHost, spec: ScrollSpec<V>): Promise<void> {
  const made = prepare(host, spec);
  if (!made) {
    host.send({ type: "error", code: "failed" });
    return;
  }
  const c = { host, spec, mount: made.mount, shown: false, fit: true, matches: null, at: 1, total: 0, scale: 1, stateTimer: null, findGen: 0, lastQuery: "" } as unknown as Ctx<V>;
  const fail = (e: unknown) => {
    if (!c.shown) host.send({ type: "error", code: classifyOfficeError(e) });
  };
  c.v = spec.make(made.mount, made.wasmUrl, {
    onVisible: (top, total) => {
      c.at = top + 1;
      c.total = total;
      scheduleState(c);
    },
    onScale: (s) => {
      c.scale = s;
      scheduleState(c);
    },
    onError: fail,
  });
  if (!(await openFile(c, fail))) return;
  applyFit(c);
  c.scale = c.v.getScale();
  c.total = spec.count(c.v);
  await waitPainted(c.mount);
  c.shown = true;
  host.send({ type: "shown", state: currentState(c) });
  wireUp(c, host.root.ownerDocument);
}
