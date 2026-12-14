// The PDF viewer. It runs inside the sealed frame (see frameHtml.ts), where it can reach nothing, and shows the file
// with PDF.js's own page viewer. Everything PDF.js would load comes from our build through the app: the worker and the
// wasm decoders arrive with `start`, the cmaps and the standard fonts only when PDF.js asks (host.need).
// Never on: scripting, eval, XFA, editing, streaming and auto-fetch, nor any address. An outside link never navigates the
// frame; it asks the app (`link`). PDF.js's own CSS is put in as a <style>; the pictures it points at are dropped.
import * as pdfjs from "pdfjs-dist";
import { PDFViewer, EventBus, PDFLinkService, PDFFindController } from "pdfjs-dist/web/pdf_viewer.mjs";
import viewerCss from "pdfjs-dist/web/pdf_viewer.css?raw";
import { tameCss } from "./pdfCss";

// pdf_viewer.mjs reads the library from this global (it is built against it).
(globalThis as unknown as { pdfjsLib: unknown }).pdfjsLib = pdfjs;

type Send = (m: Record<string, unknown>) => void;
export type PdfHost = {
  file: ArrayBuffer;
  name: string;
  root: HTMLElement;
  send: Send;
  assets: Record<string, ArrayBuffer>;
  onCmd: (f: (name: string, value?: number | string | boolean) => void) => void;
  need: (name: string) => Promise<ArrayBuffer | null>;
};

/** The first view fits the box's width but is never larger than this. */
export const FIT_MAX_SCALE = 1.5;
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];
/** A picture over this many pixels is not drawn (a decompression bomb would otherwise fill memory). */
export const MAX_IMAGE_PIXELS = 30_000_000;
/** A page's canvas is never larger than this (PDF.js scales its resolution down to fit). */
export const MAX_CANVAS_PIXELS = 16_000_000;
const STATE_EVERY_MS = 100;

const OUR_CSS = `
html,body{background:var(--paper-2,#e8e8e8)}
#root{position:relative;overflow:hidden;background:var(--paper-2,#e8e8e8)}
#viewerContainer{position:absolute;inset:0;overflow:auto;background:var(--paper-2,#e8e8e8);outline:none;-webkit-overflow-scrolling:touch}
.pdfViewer{--page-margin:8px auto 0;padding-bottom:8px}
.pdfViewer .page{background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.28);border:0;margin:8px auto 0}
.pdfViewer .page .canvasWrapper,.pdfViewer .page canvas{background:#fff}
.textLayer ::selection{background:var(--sel,rgba(0,100,255,.3))}
.pdfViewer .textLayer .highlight{background-color:color-mix(in srgb,var(--accent,#f90) 28%,transparent);color:transparent}
.pdfViewer .textLayer .highlight.selected{background-color:color-mix(in srgb,var(--accent,#f90) 50%,transparent)}
`;

/** The cmaps, standard fonts and wasm PDF.js asks for, by name, through the app. */
function makeBinaryFactory(host: PdfHost) {
  const kept = new Map<string, Promise<Uint8Array>>();
  return class AppBinaryDataFactory {
    cMapUrl: string | null;
    standardFontDataUrl: string | null;
    wasmUrl: string | null;
    constructor({ cMapUrl = null, standardFontDataUrl = null, wasmUrl = null }: { cMapUrl?: string | null; standardFontDataUrl?: string | null; wasmUrl?: string | null }) {
      this.cMapUrl = cMapUrl;
      this.standardFontDataUrl = standardFontDataUrl;
      this.wasmUrl = wasmUrl;
    }
    async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
      if (kind !== "cMapUrl" && kind !== "standardFontDataUrl" && kind !== "wasmUrl") throw new Error("unknown kind");
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(filename)) throw new Error("bad name");
      const key = `${kind}/${filename}`;
      let pending = kept.get(key);
      if (!pending) {
        pending = (async () => {
          const bytes = kind === "wasmUrl" ? host.assets[filename] : await host.need(filename);
          if (!bytes) throw new Error(`no ${filename}`);
          return new Uint8Array(bytes);
        })();
        kept.set(key, pending);
        pending.catch(() => kept.delete(key));
      }
      // The worker gets its own copy (it may be transferred).
      return (await pending).slice();
    }
  };
}


type Matches = { current: number; total: number } | null;
type Cmd = number | string | boolean | undefined;

/** Everything one PDF frame holds while it runs. */
type P = {
  host: PdfHost;
  doc: Document;
  container: HTMLElement;
  viewer: PDFViewer;
  eventBus: EventBus;
  shown: boolean;
  fit: boolean;
  matches: Matches;
  stateTimer: ReturnType<typeof setTimeout> | null;
  lastQuery: string;
};

// ---------- state sent to the app ----------
function currentState(p: P): Record<string, number> {
  const s: Record<string, number> = {
    page: p.viewer.currentPageNumber || 1,
    pages: p.viewer.pagesCount || 0,
    scale: Math.round((p.viewer.currentScale || 1) * 1000) / 1000,
  };
  if (p.matches) {
    s.matches = p.matches.total;
    s.match = p.matches.current;
  }
  return s;
}

function scheduleState(p: P): void {
  if (p.stateTimer !== null) return;
  p.stateTimer = setTimeout(() => {
    p.stateTimer = null;
    if (p.shown) p.host.send({ type: "state", state: currentState(p) });
  }, STATE_EVERY_MS);
}

/** Fit the box's width, never above FIT_MAX_SCALE (PDF.js alone would not cap). */
function applyFit(p: P): void {
  p.viewer.currentScaleValue = "page-width";
  if (p.viewer.currentScale > FIT_MAX_SCALE) p.viewer.currentScale = FIT_MAX_SCALE;
}

function wireEvents(p: P): void {
  const bus = p.eventBus;
  bus.on("pagesinit", () => applyFit(p));
  bus.on("pagechanging", () => scheduleState(p));
  bus.on("scalechanging", () => scheduleState(p));
  bus.on("pagesloaded", () => scheduleState(p));
  const onMatches = (e: { matchesCount?: { current: number; total: number } }) => {
    if (e.matchesCount) p.matches = { current: e.matchesCount.current, total: e.matchesCount.total };
    scheduleState(p);
  };
  bus.on("updatefindmatchescount", onMatches as never);
  bus.on("updatefindcontrolstate", onMatches as never);
  bus.on("pagerendered", (() => {
    if (p.shown) return;
    p.shown = true;
    p.host.send({ type: "shown", state: currentState(p) });
  }) as never);
  // The box changed size while the view is still "fit": fit again (with the cap).
  new ResizeObserver(() => {
    if (p.fit && p.viewer.pdfDocument) applyFit(p);
  }).observe(p.container);
}

// ---------- commands from the app ----------
function stepZoom(p: P, dir: number): void {
  p.fit = false;
  const now = p.viewer.currentScale;
  const next = dir > 0 ? ZOOM_STEPS.find((z) => z > now + 0.001) : [...ZOOM_STEPS].reverse().find((z) => z < now - 0.001);
  if (next !== undefined) p.viewer.currentScale = next;
}

function find(p: P, query: string, again: boolean, previous: boolean): void {
  p.eventBus.dispatch("find", {
    source: p.host,
    type: again ? "again" : "",
    query,
    caseSensitive: false,
    entireWord: false,
    highlightAll: true,
    findPrevious: previous,
    matchDiacritics: false,
  });
}

function closeFind(p: P): void {
  p.lastQuery = "";
  p.matches = null;
  p.eventBus.dispatch("findbarclose", { source: p.host });
  scheduleState(p);
}

function startFind(p: P, value: Cmd): void {
  p.lastQuery = typeof value === "string" ? value.slice(0, 200) : "";
  if (p.lastQuery === "") closeFind(p);
  else find(p, p.lastQuery, false, false);
}

function onCommand(p: P, name: string, value: Cmd): void {
  if (!p.viewer.pdfDocument) return;
  switch (name) {
    case "page":
      if (typeof value === "number" && Number.isFinite(value)) p.viewer.currentPageNumber = Math.max(1, Math.min(p.viewer.pagesCount, Math.trunc(value)));
      return;
    case "zoom":
      if (typeof value === "number") stepZoom(p, value);
      return;
    case "fit":
      p.fit = true;
      applyFit(p);
      return;
    case "find":
      startFind(p, value);
      return;
    case "findNext":
    case "findPrev":
      if (p.lastQuery) find(p, p.lastQuery, true, name === "findPrev");
      return;
    case "findClose":
      closeFind(p);
      return;
  }
}

// ---------- keys, links ----------
/** Ctrl or Cmd with a key: Find, zoom in and out, fit. */
function onModKey(p: P, e: KeyboardEvent): void {
  if (!e.altKey && (e.key === "f" || e.key === "F")) {
    e.preventDefault();
    p.host.send({ type: "wantFind" });
  } else if (e.key === "+" || e.key === "=") {
    e.preventDefault();
    stepZoom(p, 1);
  } else if (e.key === "-" || e.key === "_") {
    e.preventDefault();
    stepZoom(p, -1);
  } else if (e.key === "0") {
    e.preventDefault();
    p.fit = true;
    applyFit(p);
  }
}

function onKey(p: P, e: KeyboardEvent): void {
  if (e.ctrlKey || e.metaKey) onModKey(p, e);
  else if (!e.altKey && e.key === "PageDown") {
    e.preventDefault();
    p.viewer.nextPage();
  } else if (!e.altKey && e.key === "PageUp") {
    e.preventDefault();
    p.viewer.previousPage();
  }
}

/** No link ever navigates the frame. An inside link (PDF.js's own handler jumps); an outside one is the app's to offer. */
function onLinkClick(host: PdfHost, e: MouseEvent): void {
  const a = (e.target as Element | null)?.closest?.("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") ?? "";
  if (href && !href.startsWith("#")) host.send({ type: "link", url: a.href || href });
}

// ---------- the room ----------
/** The worker made from the code the app sent; null when it cannot be made (the error has gone to the app). */
function makeWorker(host: PdfHost): Worker | null {
  const workerCode = host.assets.worker;
  if (!workerCode) {
    host.send({ type: "error", code: "failed" });
    return null;
  }
  try {
    return new Worker(URL.createObjectURL(new Blob([workerCode], { type: "text/javascript" })));
  } catch {
    host.send({ type: "error", code: "failed" });
    return null;
  }
}

/** The scrolling box and the viewer's own element inside it. */
function mountContainer(host: PdfHost, doc: Document): { container: HTMLElement; viewerDiv: HTMLElement } {
  host.root.textContent = "";
  const container = doc.createElement("div");
  container.id = "viewerContainer";
  container.tabIndex = 0;
  const viewerDiv = doc.createElement("div");
  viewerDiv.className = "pdfViewer";
  container.appendChild(viewerDiv);
  host.root.appendChild(container);
  return { container, viewerDiv };
}

function makeViewer(container: HTMLElement, viewerDiv: HTMLElement) {
  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  const findController = new PDFFindController({ linkService, eventBus });
  const viewer = new PDFViewer({
    container,
    viewer: viewerDiv,
    eventBus,
    linkService,
    findController,
    removePageBorders: true,
    annotationMode: pdfjs.AnnotationMode.ENABLE,
    annotationEditorMode: pdfjs.AnnotationEditorType.NONE,
    maxCanvasPixels: MAX_CANVAS_PIXELS,
    // No scriptingManager: scripting stays off.
  } as never);
  linkService.setViewer(viewer);
  return { eventBus, linkService, viewer };
}

/** Opens the document with every risky thing off; null when it cannot be read (the error has gone to the app). */
async function openDocument(host: PdfHost) {
  const task = pdfjs.getDocument({
    data: new Uint8Array(host.file),
    BinaryDataFactory: makeBinaryFactory(host) as never,
    cMapUrl: "fv-cmap/",
    cMapPacked: true,
    standardFontDataUrl: "fv-font/",
    wasmUrl: "fv-wasm/",
    useWorkerFetch: false,
    isEvalSupported: false,
    enableXfa: false,
    disableAutoFetch: true,
    disableStream: true,
    disableRange: true,
    disableWorkerRendering: true,
    maxImageSize: MAX_IMAGE_PIXELS,
    verbosity: 0,
  } as never);
  try {
    return await task.promise;
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    host.send({ type: "error", code: name === "PasswordException" ? "locked" : "unreadable" });
    return null;
  }
}

export default async function start(host: PdfHost): Promise<void> {
  const doc = host.root.ownerDocument;
  const style = doc.createElement("style");
  style.textContent = tameCss(viewerCss) + OUR_CSS;
  doc.head.appendChild(style);

  const worker = makeWorker(host);
  if (!worker) return;
  worker.onerror = () => host.send({ type: "error", code: "failed" });
  pdfjs.GlobalWorkerOptions.workerPort = worker;

  const { container, viewerDiv } = mountContainer(host, doc);
  const { eventBus, linkService, viewer } = makeViewer(container, viewerDiv);
  const p: P = { host, doc, container, viewer, eventBus, shown: false, fit: true, matches: null, stateTimer: null, lastQuery: "" };
  wireEvents(p);
  host.onCmd((name, value) => onCommand(p, name, value));
  doc.addEventListener("keydown", (e) => onKey(p, e));
  container.addEventListener("click", (e) => onLinkClick(host, e), true);

  const pdf = await openDocument(host);
  if (!pdf) return;
  viewer.setDocument(pdf);
  linkService.setDocument(pdf, null);
  (viewer as unknown as { pagesPromise?: Promise<unknown> }).pagesPromise?.catch(() => {
    if (!p.shown) host.send({ type: "error", code: "unreadable" });
  });
}
