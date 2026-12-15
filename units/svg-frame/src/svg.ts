// The SVG viewer. It runs inside the sealed frame (see frameHtml.ts), where it can reach nothing.
// The browser's own SVG engine is NEVER given the file: a Worker (made from a blob; the app hands its code in with `start`) draws the picture
// with resvg (WebAssembly) into pixels, and the frame shows those pixels on a <canvas>. A picture that makes the renderer slow, or ask for a
// great deal of memory, can therefore harm only the worker, and the frame stops the worker after LIMIT_MS of one render.
// Zoom draws the picture again at the new size (at most MAX_PIXELS pixels), and the last picture stays on screen until the new one is ready.
import { facesFor } from "@kaigilb/gilbplatformcode-svg-note";
import type { DrawBox } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { SVG_SLOW, SVG_TOO_BIG, SVG_UNREADABLE } from "@kaigilb/gilbplatformcode-svg-note";
import type { RenderAnswer, RenderMessage } from "./svg.worker";

type Send = (m: Record<string, unknown>) => void;
export type SvgHost = {
  file: ArrayBuffer;
  name: string;
  root: HTMLElement;
  send: Send;
  assets: Record<string, ArrayBuffer>;
  /** One of the viewer's own files by name (a font), from the app; null when it has none or does not answer. */
  need: (name: string) => Promise<ArrayBuffer | null>;
  onCmd: (f: (name: string, value?: number | string | boolean) => void) => void;
};

/** One render may take this long; then the worker is stopped. */
export const LIMIT_MS = 5000;
/** A worker whose wasm memory passed this is stopped after its render: wasm memory never shrinks, so it would hold it for as long as the file is open. */
export const HELD_MAX_BYTES = 256 * 1024 * 1024;
/** The screen's pixel ratio is counted up to this. */
export const MAX_DPR = 3;
/** Zoom steps, as multiples of the picture fitted into the box. */
export const ZOOM_STEPS = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4];
const FIT_INDEX = ZOOM_STEPS.indexOf(1);
const PAD = 8;
const RESIZE_WAIT_MS = 200;

export type Fail = "slow" | "unreadable" | "too-big" | "failed";
export type Drawn = Extract<RenderAnswer, { ok: true }>;
const LINES: Record<Fail, string> = { slow: SVG_SLOW, unreadable: SVG_UNREADABLE, "too-big": SVG_TOO_BIG, failed: SVG_UNREADABLE };

const STYLE = `
#root{display:flex;padding:${PAD}px;box-sizing:border-box;background:var(--paper,#fff)}
#root canvas{display:block;margin:auto;flex:none;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.2)}
#root .quiet{position:fixed;left:12px;top:8px;margin:0;font-size:12.5px;color:var(--ink-soft,#555);background:var(--paper,#fff);padding:2px 6px;border-radius:4px}
`;

type Slot = { worker: Worker | null; url: string };

function stopSlot(slot: Slot): void {
  slot.worker?.terminate();
  slot.worker = null;
  if (slot.url) URL.revokeObjectURL(slot.url);
  slot.url = "";
}

/** A new worker in the slot, and the files it needs (copies: the frame keeps its own for the next worker). */
function spawn(host: SvgHost, slot: Slot): Record<string, ArrayBuffer> {
  const { worker: code, ...rest } = host.assets;
  slot.url = URL.createObjectURL(new Blob([code!], { type: "text/javascript" }));
  slot.worker = new Worker(slot.url);
  return Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v.slice(0)]));
}

/** What a worker said: the pixels, or one of the error words. */
function readAnswer(a: RenderAnswer | null): Drawn | Fail {
  if (a && a.ok === true) return a;
  return a && a.ok === false && a.error ? a.error : "failed";
}

/** Runs `send`, then waits for the worker's answer, an error of the worker, or the time limit, whichever comes first. */
function answerWithin(w: Worker, limitMs: number, send: () => void): Promise<Drawn | Fail> {
  return new Promise((resolve) => {
    const end = (r: Drawn | Fail) => {
      clearTimeout(timer);
      resolve(r);
    };
    const timer = setTimeout(() => end("slow"), limitMs);
    w.onerror = () => end("failed");
    w.onmessage = (e: MessageEvent) => end(readAnswer(e.data as RenderAnswer | null));
    try {
      send();
    } catch {
      end("failed");
    }
  });
}

/** The worker and its limit: one render at a time. A worker that went over the limit (or failed) is stopped, and the next render starts a new one. */
export function createDrawer(host: SvgHost, limitMs: number = LIMIT_MS) {
  const slot: Slot = { worker: null, url: "" };
  const draw = async (box: DrawBox): Promise<Drawn | Fail> => {
    let assets: Record<string, ArrayBuffer> | undefined;
    try {
      if (!slot.worker) assets = spawn(host, slot);
    } catch {
      stopSlot(slot);
      return "failed";
    }
    const w = slot.worker!;
    const file = host.file.slice(0);
    const msg: RenderMessage = { op: "render", svg: file, box, ...(assets ? { assets } : {}) };
    const r = await answerWithin(w, limitMs, () => w.postMessage(msg, [file, ...Object.values(assets ?? {})]));
    // A failure (a trap included), a timeout, or a worker that grew big: stopped; the next render starts a new one.
    if (typeof r === "string" || !(r.wasmBytes <= HELD_MAX_BYTES)) stopSlot(slot);
    return r;
  };
  return { draw, stop: () => stopSlot(slot) };
}

/** The canvas for a drawn picture; its size on screen is the picture's, never the pixel count's. */
function canvasFor(doc: Document, d: Drawn): HTMLCanvasElement {
  const c = doc.createElement("canvas");
  c.width = d.width;
  c.height = d.height;
  c.style.width = `${d.cssWidth}px`;
  c.style.height = `${d.cssHeight}px`;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(d.rgba), d.width, d.height), 0, 0);
  return c;
}

type View = { index: number; shown: boolean; busy: boolean; again: boolean; canvas: HTMLCanvasElement | null; line: HTMLElement | null };

/** A quiet line over the picture (the last picture stays), or none. */
function setLine(doc: Document, host: SvgHost, v: View, text: string | null): void {
  v.line?.remove();
  v.line = null;
  if (!text) return;
  const p = doc.createElement("p");
  p.className = "quiet";
  p.textContent = text;
  p.setAttribute("role", "status");
  host.root.appendChild(p);
  v.line = p;
}

/** The drawn picture replaces the last one in one step. */
function put(doc: Document, host: SvgHost, v: View, d: Drawn): void {
  const next = canvasFor(doc, d);
  if (v.canvas) v.canvas.replaceWith(next);
  else host.root.appendChild(next);
  v.canvas = next;
  setLine(doc, host, v, null);
  if (!v.shown) {
    v.shown = true;
    host.send({ type: "shown" });
  }
}

const boxOf = (host: SvgHost, index: number): DrawBox => ({
  width: Math.max(1, host.root.clientWidth - 2 * PAD),
  height: Math.max(1, host.root.clientHeight - 2 * PAD),
  dpr: Math.min(window.devicePixelRatio || 1, MAX_DPR),
  zoom: ZOOM_STEPS[index] ?? 1,
});

/** Draws at the view's zoom; a request that arrives while one is drawing runs once after it. */
async function redraw(doc: Document, host: SvgHost, drawer: ReturnType<typeof createDrawer>, v: View, lastGood: { index: number }): Promise<void> {
  if (v.busy) {
    v.again = true;
    return;
  }
  v.busy = true;
  try {
    do {
      v.again = false;
      const r = await drawer.draw(boxOf(host, v.index));
      if (typeof r !== "string") {
        lastGood.index = v.index;
        put(doc, host, v, r);
      } else if (!v.shown) {
        host.send({ type: "error", code: r });
        return;
      } else {
        // The picture on screen stays; the zoom goes back to the one it was drawn at.
        v.index = lastGood.index;
        setLine(doc, host, v, LINES[r]);
      }
    } while (v.again);
  } finally {
    v.busy = false;
  }
}

/**
 * Asks the app for the font faces this picture's text needs (none for a picture with no text) and keeps them with the other files, so a worker
 * started later (after one was stopped) gets them too. False when Regular was asked for and did not come: the text would be missing.
 */
export async function fetchFaces(host: SvgHost): Promise<boolean> {
  const names = facesFor(new Uint8Array(host.file));
  const got = await Promise.all(names.map((n) => host.need(n).catch(() => null)));
  names.forEach((n, i) => {
    if (got[i]) host.assets[n] = got[i]!;
  });
  return !names.some((n, i) => !got[i] && n.endsWith("-Regular.ttf"));
}

export default async function start(host: SvgHost): Promise<void> {
  const doc = host.root.ownerDocument;
  const style = doc.createElement("style");
  style.textContent = STYLE;
  doc.head.appendChild(style);
  if (!host.assets.worker) {
    host.send({ type: "error", code: "failed" });
    return;
  }
  if (!(await fetchFaces(host))) {
    host.send({ type: "error", code: "failed" });
    return;
  }
  const drawer = createDrawer(host);
  const v: View = { index: FIT_INDEX, shown: false, busy: false, again: false, canvas: null, line: null };
  const lastGood = { index: FIT_INDEX };
  const go = () => void redraw(doc, host, drawer, v, lastGood);
  host.onCmd((name, value) => {
    if (name === "fit") v.index = FIT_INDEX;
    else if (name === "zoom" && typeof value === "number") v.index = Math.min(ZOOM_STEPS.length - 1, Math.max(0, v.index + (value < 0 ? -1 : 1)));
    else return;
    go();
  });
  let resizeTimer: ReturnType<typeof setTimeout> | undefined;
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(go, RESIZE_WAIT_MS);
  });
  go();
}
