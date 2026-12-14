// The Excel viewer. It runs inside the sealed frame (see frameHtml.ts), where it can reach nothing, and shows the workbook with silurus's
// XlsxViewer (@silurus/ooxml): the grid drawn on canvas, silurus's own sheet tabs, and its own Find. The parser's wasm arrives with `start`;
// silurus's own Worker and fetch are answered by the resolver (office-frame-kit's resolver.ts), which refuses every other address.
// Nothing in a workbook runs: silurus has no macro engine (an .xlsm shows its cells as stored), and a formula is shown by its stored result, never calculated or fetched.
// The grid's chrome (sheet tabs, row and column headers) takes the app's colours through silurus's own --ooxml-xlsx-chrome-* variables, so it follows light and dark.
// No web font is ever asked for: text is drawn in the machine's own fonts. An outside link never navigates the frame (window.open is the app's `link` message).
// A sheet over silurus's limits is not drawn: a line in the box says so, with Download, and the sheet tabs stay usable. silurus stops reading after such a sheet,
// so the sheet is found first and the file silurus gets has it replaced by an empty sheet of the same name (see ./xlsxSheets.ts); the line sits over it.
import { resolver } from "@kaigilb/gilbplatformcode-office-frame-kit/shim";
import { XlsxViewer } from "@silurus/ooxml/xlsx";
import { prepass } from "@kaigilb/gilbplatformcode-office-frame-kit/prepass";
import { blankSheetParts, listSheets, oversizeSheetParts, type SheetEntry } from "./xlsxSheets";
import { classifyOfficeError, nextZoom, STATE_EVERY_MS, type OfficeHost } from "@kaigilb/gilbplatformcode-office-frame-kit/host";
import { guardLinkClick } from "@kaigilb/gilbplatformcode-office-frame-kit/scrollFrame";

/** Worksheet limits (the bake-off's settings): a sheet over any of them is refused by silurus with code `ooxml-resource-limit`. */
export const SHEET_LIMITS = { maxRows: 1048576, maxCells: 2000000, maxOwnedUtf8Bytes: 268435456, maxJsonBytes: 536870912 };
export const TOO_BIG_SHEET = "This sheet is too big to show here.";
export const BAD_SHEET = "The app can't show this sheet.";
/** A sheet silurus refuses after it was opened is emptied and the viewer made again this many times at most. */
const MAX_REBUILDS = 6;

const OUR_CSS = `
html,body{background:var(--paper-2,#e8e8e8)}
#root{position:relative;overflow:hidden;background:var(--paper-2,#e8e8e8)}
#fv-excel{position:absolute;inset:0;--ooxml-xlsx-chrome-background:var(--surface-sunken,#f1f1f1);--ooxml-xlsx-chrome-surface:var(--surface,#fff);--ooxml-xlsx-chrome-surface-muted:var(--surface-sunken,#eee);--ooxml-xlsx-chrome-text:var(--ink,#111);--ooxml-xlsx-chrome-text-muted:var(--ink-soft,#555);--ooxml-xlsx-chrome-border:var(--line,#ccc);--ooxml-xlsx-chrome-selection-background:var(--sel,#e4e4e4);--ooxml-xlsx-chrome-accent:var(--accent,#06c)}
#fv-sheetline{position:absolute;left:0;right:0;top:0;display:none;flex-direction:column;align-items:center;justify-content:center;gap:12px;background:var(--paper,#fff);z-index:5;font:13px/1.4 var(--fv-font,system-ui,sans-serif);color:var(--ink-soft,#555)}
/* silurus's own arrows beside its tab strip repeat our Previous and Next sheet, in another style: they are hidden, the tab strip stays. */
.xlsx-tab-nav{display:none !important}
#fv-sheetline p{margin:0}
#fv-sheetline button{min-height:36px;padding:0 16px;border:1px solid var(--line,#ccc);border-radius:var(--r-md,6px);background:var(--surface,#fff);color:var(--ink,#111);font:inherit;cursor:pointer}
#fv-sheetline button:hover{border-color:var(--accent,#06c)}
`;

type Matches = { current: number; total: number } | null;

/** Everything one Excel frame holds while it runs. */
type X = {
  host: OfficeHost;
  mount: HTMLElement;
  wasmUrl: string;
  lineBox: HTMLElement;
  lineText: HTMLElement;
  shown: boolean;
  /** The workbook itself is open (silurus has read it); an error after this is about one sheet. */
  loaded: boolean;
  matches: Matches;
  sheet: number;
  sheets: number;
  scale: number;
  sheetName: string;
  lineUp: boolean;
  stateTimer: ReturnType<typeof setTimeout> | null;
  viewer: XlsxViewer | null;
  rebuilds: number;
  rebuilding: Promise<void>;
  /** The sheets in workbook order, and the ones shown as a line: index -> the words. */
  entries: SheetEntry[];
  lined: Map<number, string>;
  /** The bytes silurus is given: the file after the picture pre-pass, with every sheet that cannot be shown emptied. */
  data: ArrayBuffer;
  tabTarget: string | null;
  findGen: number;
  lastQuery: string;
};

// ---------- the line for a sheet that cannot be shown ----------
/** The line covers the grid and leaves the sheet tabs (the strip at the bottom) free. */
function makeLine(host: OfficeHost, doc: Document): { lineBox: HTMLElement; lineText: HTMLElement } {
  const lineBox = doc.createElement("div");
  lineBox.id = "fv-sheetline";
  lineBox.setAttribute("role", "status");
  const lineText = doc.createElement("p");
  const lineButton = doc.createElement("button");
  lineButton.type = "button";
  lineButton.textContent = "Download";
  lineButton.addEventListener("click", () => host.send({ type: "wantDownload" }));
  lineBox.append(lineText, lineButton);
  host.root.appendChild(lineBox);
  return { lineBox, lineText };
}

/** silurus's own tab strip: the smallest element under the viewer that holds the shown sheet names and has no grid in it. */
function tabStrip(x: X): HTMLElement | null {
  const names = x.entries.filter((e) => !e.hidden).map((e) => e.name);
  if (names.length === 0) return null;
  let best: HTMLElement | null = null;
  for (const el of Array.from(x.mount.querySelectorAll<HTMLElement>("div"))) {
    const t = el.textContent ?? "";
    if (!names.slice(0, 40).every((n) => t.includes(n))) continue;
    if (el.querySelector("canvas")) continue;
    if (!best || best.contains(el)) best = el;
  }
  return best;
}

function placeLine(x: X): void {
  const tabs = tabStrip(x);
  x.lineBox.style.bottom = (tabs ? Math.ceil(tabs.getBoundingClientRect().height) : 0) + "px";
}

function showLine(x: X, text: string): void {
  x.lineText.textContent = text;
  x.lineUp = true;
  placeLine(x);
  x.lineBox.style.display = "flex";
  scheduleState(x);
}

function hideLine(x: X): void {
  if (!x.lineUp) return;
  x.lineUp = false;
  x.lineBox.style.display = "none";
  scheduleState(x);
}

/** The line for the sheet that is shown now, or none. */
function syncLine(x: X): void {
  const text = x.lined.get(x.viewer?.sheetIndex ?? -1);
  if (text !== undefined) showLine(x, text);
  else hideLine(x);
}

// ---------- state ----------
function currentState(x: X): Record<string, number | string | boolean> {
  const s: Record<string, number | string | boolean> = {
    sheet: Math.max(1, x.sheet),
    sheets: Math.max(x.sheets, 0),
    sheetName: x.sheetName.slice(0, 190),
    scale: Math.round(x.scale * 1000) / 1000,
  };
  if (x.lineUp) s.sheetLine = true;
  if (x.matches) {
    s.matches = x.matches.total;
    s.match = x.matches.current;
  }
  return s;
}

function scheduleState(x: X): void {
  if (x.stateTimer !== null) return;
  x.stateTimer = setTimeout(() => {
    x.stateTimer = null;
    if (x.shown) x.host.send({ type: "state", state: currentState(x) });
  }, STATE_EVERY_MS);
}

/** Where the viewer is: the sheet's place among the sheets that are shown (hidden ones are not counted), and its name. */
function readPlace(x: X): void {
  const v = x.viewer;
  if (!v) return;
  const i = v.sheetIndex;
  x.sheetName = v.sheetNames[i] ?? "";
  if (x.entries.length === v.sheetNames.length) {
    x.sheets = x.entries.filter((e) => !e.hidden).length;
    x.sheet = x.entries.slice(0, i + 1).filter((e) => !e.hidden).length;
  } else {
    x.sheets = v.visibleSheetCount;
    x.sheet = i + 1;
  }
}

// ---------- the viewer, and a sheet it refuses ----------
/** An error from silurus. Before the workbook is open it is the file's; after, it is about the sheet that is shown. */
function fail(x: X, e: unknown, sheetIndex?: number): void {
  if (!x.loaded) {
    x.host.send({ type: "error", code: classifyOfficeError(e) });
    return;
  }
  const i = sheetIndex ?? x.viewer?.sheetIndex ?? 0;
  if (x.lined.has(i)) return;
  x.lined.set(i, classifyOfficeError(e) === "too-big" ? TOO_BIG_SHEET : BAD_SHEET);
  syncLine(x);
  // silurus reads no further after a refused sheet: the sheet is emptied and the viewer made again, so the tabs work.
  x.rebuilding = x.rebuilding.then(() => rebuild(x, i));
}

/** The options of one viewer; what it reports counts only while it is still the viewer the frame holds. */
function viewerOptions(x: X, self: () => XlsxViewer) {
  return {
    hiddenSheetMode: "skip" as const,
    xlsxWorksheetLimits: SHEET_LIMITS,
    showZoomSlider: false,
    wasmUrl: x.wasmUrl,
    onSheetChange: () => {
      if (x.viewer !== self()) return;
      readPlace(x);
      syncLine(x);
      scheduleState(x);
    },
    onScaleChange: (s: number) => {
      if (x.viewer !== self()) return;
      x.scale = s;
      scheduleState(x);
    },
    onError: (e: unknown) => {
      if (x.viewer === self()) fail(x, e);
    },
  };
}

/** A viewer over `bytes`, at sheet `at`; the one before it is destroyed. */
async function openViewer(x: X, bytes: ArrayBuffer, at: number): Promise<XlsxViewer> {
  const old = x.viewer;
  x.viewer = null;
  try {
    old?.destroy();
  } catch {
    /* already gone */
  }
  x.mount.textContent = "";
  const v: XlsxViewer = new XlsxViewer(x.mount, viewerOptions(x, () => v));
  x.viewer = v;
  await v.load(bytes);
  if (at > 0) await v.goToSheet(at);
  return v;
}

async function rebuild(x: X, index: number): Promise<void> {
  if (x.rebuilds >= MAX_REBUILDS) return;
  x.rebuilds++;
  const part = x.entries[index]?.part;
  const patched = part ? blankSheetParts(new Uint8Array(x.data), [part]) : null;
  // The sheet cannot be emptied (a very large file): its line stays and the tabs may not answer; Download is there.
  if (!patched) return;
  x.data = patched;
  const want = x.entries.findIndex((e) => e.name === x.tabTarget && !e.hidden);
  try {
    const v = await openViewer(x, x.data, want >= 0 ? want : index);
    if (x.scale !== 1) v.setScale(x.scale);
    x.matches = null;
    readPlace(x);
    syncLine(x);
    scheduleState(x);
  } catch {
    syncLine(x);
  }
}

/** Sheets over the cell or row limit are emptied before silurus reads anything: it stops reading after a refused sheet. */
function emptyOversizeSheets(x: X): void {
  const over = oversizeSheetParts(new Uint8Array(x.data), SHEET_LIMITS);
  if (over.size === 0) return;
  const patched = blankSheetParts(new Uint8Array(x.data), [...over]);
  if (!patched) return;
  x.data = patched;
  x.entries.forEach((e, i) => {
    if (e.part && over.has(e.part)) x.lined.set(i, TOO_BIG_SHEET);
  });
}

/** Reads the file and opens the viewer on it; false when that did not work (the error has gone to the app). */
async function openFile(x: X): Promise<boolean> {
  try {
    const pre = prepass(x.host.file);
    if (pre.tooBig) {
      x.host.send({ type: "error", code: "too-big" });
      return false;
    }
    x.data = pre.data;
    x.entries = listSheets(new Uint8Array(x.data));
    emptyOversizeSheets(x);
    await openViewer(x, x.data, 0);
    return true;
  } catch (e) {
    fail(x, e);
    return false;
  }
}

/** A canvas of grid size that has been painted. */
function painted(mount: HTMLElement): boolean {
  for (const c of Array.from(mount.querySelectorAll("canvas"))) {
    if (c.width < 50) continue;
    try {
      const ctx = c.getContext("2d");
      if (!ctx) return true;
      const d = ctx.getImageData(0, 0, c.width, Math.min(c.height, 300)).data;
      for (let k = 3; k < d.length; k += 20) if (d[k] !== 0) return true;
    } catch {
      return true;
    }
  }
  return false;
}

async function waitFirstSheet(x: X): Promise<void> {
  const t0 = performance.now();
  while (!painted(x.mount) && !x.lineUp && performance.now() - t0 < 15000) await new Promise((r) => setTimeout(r, 25));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
}

// ---------- commands from the app ----------
function stepZoom(x: X, dir: number): void {
  const v = x.viewer;
  if (!v) return;
  const next = nextZoom(v.getScale(), dir);
  if (next !== undefined) v.setScale(next);
}

function moveSheet(x: X, name: "prevSheet" | "nextSheet"): void {
  const v = x.viewer;
  if (!v) return;
  const before = v.sheetIndex;
  void (name === "prevSheet" ? v.prevSheet() : v.nextSheet()).catch((e) => fail(x, e, before));
}

async function find(x: X, query: string): Promise<void> {
  const gen = ++x.findGen;
  const cur = x.viewer as XlsxViewer;
  try {
    const list = await cur.findText(query, { caseSensitive: false });
    if (gen !== x.findGen) return;
    x.matches = { total: list.length, current: 0 };
    if (list.length > 0) {
      const m = await (x.viewer as XlsxViewer).findNext();
      if (gen !== x.findGen) return;
      x.matches.current = (m?.matchIndex ?? 0) + 1;
    }
  } catch {
    if (gen === x.findGen) x.matches = { total: 0, current: 0 };
  }
  scheduleState(x);
}

async function stepMatch(x: X, dir: 1 | -1): Promise<void> {
  if (!x.matches || x.matches.total === 0) return;
  const gen = ++x.findGen;
  try {
    const v = x.viewer as XlsxViewer;
    const m = dir > 0 ? await v.findNext() : await v.findPrev();
    if (gen !== x.findGen) return;
    if (m) x.matches.current = m.matchIndex + 1;
  } catch {
    /* the match stays as it was */
  }
  scheduleState(x);
}

function closeFind(x: X): void {
  x.findGen++;
  x.lastQuery = "";
  x.matches = null;
  x.viewer?.clearFind();
  scheduleState(x);
}

function startFind(x: X, value: unknown): void {
  x.lastQuery = typeof value === "string" ? value.slice(0, 200) : "";
  if (x.lastQuery === "") closeFind(x);
  else void find(x, x.lastQuery);
}

function onCommand(x: X, name: string, value: number | string | boolean | undefined): void {
  switch (name) {
    case "prevSheet":
    case "nextSheet":
      moveSheet(x, name);
      return;
    case "zoom":
      if (typeof value === "number") stepZoom(x, value);
      return;
    case "find":
      startFind(x, value);
      return;
    case "findNext":
    case "findPrev":
      if (x.lastQuery) void stepMatch(x, name === "findPrev" ? -1 : 1);
      return;
    case "findClose":
      closeFind(x);
      return;
  }
}

function onKey(x: X, e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && !e.altKey && (e.key === "f" || e.key === "F")) {
    e.preventDefault();
    x.host.send({ type: "wantFind" });
  } else if (mod && (e.key === "+" || e.key === "=")) {
    e.preventDefault();
    stepZoom(x, 1);
  } else if (mod && (e.key === "-" || e.key === "_")) {
    e.preventDefault();
    stepZoom(x, -1);
  }
}

/** A click on a sheet tab: remember which sheet it names, so that after a sheet is emptied and the viewer made again, the person lands where they clicked. */
function onTabClick(x: X, e: MouseEvent): void {
  const text = (e.target as Element | null)?.textContent?.trim() ?? "";
  x.tabTarget = text !== "" && text.length <= 64 && x.entries.some((en) => en.name === text) ? text : null;
}

function wireUp(x: X, doc: Document): void {
  new ResizeObserver(() => {
    if (x.lineUp) placeLine(x);
  }).observe(x.mount);
  x.host.onCmd((name, value) => onCommand(x, name, value));
  doc.addEventListener("keydown", (e) => onKey(x, e));
  doc.addEventListener("click", (e) => onTabClick(x, e), true);
  doc.addEventListener("click", (e) => guardLinkClick(x.host, e), true);
}

// ---------- start ----------
/** Our style, the wasm made fetchable, window.open turned into the app's `link`, the mount and the line; null when the wasm did not come. */
function prepare(host: OfficeHost, doc: Document): { mount: HTMLElement; wasmUrl: string; lineBox: HTMLElement; lineText: HTMLElement } | null {
  const style = doc.createElement("style");
  style.textContent = OUR_CSS;
  doc.head.appendChild(style);
  const wasm = host.assets["xlsx_parser_bg.wasm"];
  if (!wasm) return null;
  const wasmUrl = resolver.allow("xlsx_parser_bg.wasm", wasm);
  // An outside link asks the app (silurus calls window.open for it); the frame itself never opens a window.
  window.open = ((url?: string | URL) => {
    if (url !== undefined && String(url) !== "") host.send({ type: "link", url: String(url) });
    return null;
  }) as typeof window.open;
  host.root.textContent = "";
  const mount = doc.createElement("div");
  mount.id = "fv-excel";
  host.root.appendChild(mount);
  return { mount, wasmUrl, ...makeLine(host, doc) };
}

export default async function start(host: OfficeHost): Promise<void> {
  const doc = host.root.ownerDocument;
  const made = prepare(host, doc);
  if (!made) {
    host.send({ type: "error", code: "failed" });
    return;
  }
  const x: X = {
    host, ...made, shown: false, loaded: false, matches: null, sheet: 0, sheets: 0, scale: 1, sheetName: "", lineUp: false, stateTimer: null,
    viewer: null, rebuilds: 0, rebuilding: Promise.resolve(), entries: [], lined: new Map(), data: host.file, tabTarget: null, findGen: 0, lastQuery: "",
  };
  if (!(await openFile(x))) return;
  x.loaded = true;
  const first = x.viewer as XlsxViewer | null;
  if (!first) return;
  readPlace(x);
  x.scale = first.getScale();
  await waitFirstSheet(x);
  syncLine(x);
  x.shown = true;
  host.send({ type: "shown", state: currentState(x) });
  wireUp(x, doc);
}
