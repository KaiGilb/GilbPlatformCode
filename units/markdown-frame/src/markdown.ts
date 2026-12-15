// The Markdown viewer. It runs inside the sealed frame (see frameHtml.ts), where it can reach nothing,
// and builds its page with createElement and textContent from an allow-list: no innerHTML, no React.
// Raw HTML in the file is shown as literal text; a link never navigates the frame, it asks the app.
// The parser runs in a Worker the frame makes from a blob (the app hands its code in with `start`), so a note
// that makes it slow cannot freeze the frame or, in Firefox and WebKit where they share a thread, the app.
// The frame's own thread only builds DOM, in slices of at most SLICE_MS with a yield between.
import { decodeText } from "@kaigilb/gilbplatformcode-text-view/decodeText";
import { createBuilder, frontBlock, jumpTarget, STYLE, type Builder } from "./mdDom";
import { attachMdFind } from "./mdFind";
import type { FrontRow, HNode } from "./mdCore";

type Send = (m: Record<string, unknown>) => void;
export type MarkdownHost = {
  file: ArrayBuffer;
  name: string;
  root: HTMLElement;
  send: Send;
  assets: Record<string, ArrayBuffer>;
  onCmd: (f: (name: string, value?: number | string | boolean) => void) => void;
};

/** The longest the frame's thread works before it yields. */
export const SLICE_MS = 30;
/** The worker is stopped after this long. */
export const WORKER_LIMIT_MS = 20_000;

type WorkerAnswer = { rows?: FrontRow[]; tree?: HNode; error?: string };

/** Parse in the worker. Rejects with an error code (as a string) when it fails, is too big, or runs over WORKER_LIMIT_MS. */
function parseInWorker(code: ArrayBuffer, text: string): Promise<{ rows: FrontRow[]; tree: HNode }> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    let url = "";
    try {
      url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
      worker = new Worker(url);
    } catch {
      reject("failed");
      return;
    }
    const done = () => {
      clearTimeout(timer);
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    const timer = setTimeout(() => {
      done();
      reject("failed");
    }, WORKER_LIMIT_MS);
    worker.onmessage = (e: MessageEvent) => {
      done();
      const a = (e.data ?? {}) as WorkerAnswer;
      if (a.tree && a.rows) resolve({ rows: a.rows, tree: a.tree });
      else reject(a.error === "too-big" ? "too-big" : "failed");
    };
    worker.onerror = () => {
      done();
      reject("failed");
    };
    worker.postMessage({ text });
  });
}

const yieldNow = () => new Promise<void>((r) => setTimeout(r, 0));

/** A link in the page never navigates the frame: it jumps inside the page or asks the app (which shows it in a row, and opens it only on the person's say). */
function wireLinks(doc: Document, host: MarkdownHost): void {
  const activate = (el: Element | null) => {
    const a = el?.closest("a[role=link]") as HTMLElement | null;
    if (!a) return false;
    if (a.dataset.jump !== undefined) {
      jumpTarget(doc, a.dataset.jump)?.scrollIntoView({ block: "start" });
    } else if (a.dataset.url) {
      host.send({ type: "link", url: a.dataset.url });
    }
    return true;
  };
  host.root.addEventListener("click", (e) => {
    if (activate(e.target as Element)) e.preventDefault();
  });
  host.root.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && activate(e.target as Element)) e.preventDefault();
  });
}

/** Build the page in slices with a yield between; the first slice on screen is `shown`. */
async function buildInSlices(doc: Document, builder: Builder, page: HTMLElement, host: MarkdownHost): Promise<void> {
  let first = true;
  for (;;) {
    const finished = builder.step(SLICE_MS);
    if (first) {
      first = false;
      if (finished && page.childNodes.length === 0) {
        const empty = doc.createElement("p");
        empty.className = "quiet";
        empty.textContent = "This file is empty.";
        page.appendChild(empty);
      }
      // The first slice is on the page: the person sees the note while the rest is built.
      host.send({ type: "shown" });
    }
    if (finished) return;
    await yieldNow();
  }
}

export default async function start(host: MarkdownHost): Promise<void> {
  const doc = host.root.ownerDocument;
  const decoded = decodeText(host.file);
  if (!decoded) {
    host.send({ type: "error", code: "unreadable" });
    return;
  }
  const style = doc.createElement("style");
  style.textContent = STYLE;
  doc.head.appendChild(style);
  const code = host.assets.worker;
  if (!code) {
    host.send({ type: "error", code: "failed" });
    return;
  }
  let parsed: { rows: FrontRow[]; tree: HNode };
  try {
    parsed = await parseInWorker(code, decoded.text);
  } catch (e) {
    host.send({ type: "error", code: e === "too-big" ? "too-big" : "failed" });
    return;
  }
  const page = doc.createElement("div");
  page.className = "page";
  if (parsed.rows.length > 0) page.appendChild(frontBlock(doc, parsed.rows));
  host.root.textContent = "";
  host.root.appendChild(page);
  wireLinks(doc, host);
  const finder = attachMdFind(doc, page, host);
  await buildInSlices(doc, createBuilder(doc, parsed.tree, page), page, host);
  // A search asked for while the page was still being built is run again over the whole page.
  finder.refresh();
}
