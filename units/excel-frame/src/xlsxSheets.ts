// What the Excel viewer needs to know about a workbook before silurus reads it.
// silurus refuses a sheet over its limits (code `ooxml-resource-limit`), and after that refusal its reader is stuck: every later sheet is refused too, so
// the person would be left with one dead sheet and dead tabs. So a sheet that is over the limits is found here first (its cells and rows are counted while
// its XML streams past, nothing kept), and the file silurus gets has that one sheet replaced by an empty sheet of the same name. The viewer then shows its
// own line over that sheet, and every other sheet opens as usual.
import { strToU8, Unzip, UnzipInflate, UnzipPassThrough, unzipSync, zipSync } from "fflate";

export type SheetEntry = { name: string; hidden: boolean; part: string | null };
export type SheetLimits = { maxRows: number; maxCells: number };

/** A sheet whose XML is smaller than this cannot hold more rows or cells than the limits (a cell takes at least 4 bytes, `<c/>`): it is not read. */
export const MIN_SCAN_BYTES = 6_000_000;
/** One sheet is read this far at most; a sheet that goes on past it is over the limits (silurus's own byte limit is 256 MB). */
export const MAX_SCAN_BYTES = 256 * 1024 * 1024;
/** The compressed bytes given to the reader at a time (a slice inflates to at most about a thousand times its size). */
const SLICE = 4096;
/** The workbook's two small parts are read only up to this size. */
const MAX_BOOK_PART = 16 * 1024 * 1024;
/** An archive that unzips to more than this is not rewritten. */
export const MAX_REWRITE_BYTES = 256 * 1024 * 1024;

export const BLANK_SHEET = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData/></worksheet>';

const WORKBOOK = "xl/workbook.xml";
const WORKBOOK_RELS = "xl/_rels/workbook.xml.rels";
const SHEET_PART = /^xl\/worksheets\/[^/]+\.xml$/;

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`(?:^|[\\s])(?:[A-Za-z0-9_-]+:)?${name}\\s*=\\s*("([^"]*)"|'([^']*)')`).exec(tag);
  return m ? (m[2] ?? m[3] ?? "") : null;
};
const unxml = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** The workbook's relationships: id -> target of each one that stays inside the file. */
function relationTargets(relsPart: Uint8Array | undefined): Map<string, string> {
  const targets = new Map<string, string>();
  if (!relsPart) return targets;
  for (const m of new TextDecoder().decode(relsPart).matchAll(/<(?:[A-Za-z0-9_-]+:)?Relationship\b[^>]*>/g)) {
    const id = attr(m[0], "Id");
    const target = attr(m[0], "Target");
    if (id !== null && target !== null && attr(m[0], "TargetMode") !== "External") targets.set(id, unxml(target));
  }
  return targets;
}

/** The archive path of a sheet from its relationship target, or null. */
function sheetPartOf(target: string | undefined): string | null {
  if (target === undefined) return null;
  return target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
}

/** The sheets in workbook order: name, whether silurus hides it (hidden and very hidden), and the part that holds it. Empty when the two small parts cannot be read. */
export function listSheets(data: Uint8Array): SheetEntry[] {
  try {
    const files = unzipSync(data, { filter: (f) => (f.name === WORKBOOK || f.name === WORKBOOK_RELS) && f.originalSize <= MAX_BOOK_PART });
    const book = files[WORKBOOK];
    if (!book) return [];
    const targets = relationTargets(files[WORKBOOK_RELS]);
    const out: SheetEntry[] = [];
    for (const m of new TextDecoder().decode(book).matchAll(/<(?:[A-Za-z0-9_-]+:)?sheet\b[^>]*>/g)) {
      const name = attr(m[0], "name");
      if (name === null) continue;
      const rid = attr(m[0], "id");
      const state = attr(m[0], "state");
      out.push({ name: unxml(name), hidden: state === "hidden" || state === "veryHidden", part: sheetPartOf(rid === null ? undefined : targets.get(rid)) });
    }
    return out;
  } catch {
    return [];
  }
}

type Count = { rows: number; cells: number };

const isNameByte = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45;
const isDelimiter = (d: number) => d === 32 || d === 62 || d === 47 || d === 9 || d === 10 || d === 13;

/** The name after a `<` at i: where it starts (after a `x:` prefix) and where it ends. */
function tagName(buf: Uint8Array, i: number): { start: number; end: number } {
  const n = buf.length;
  let j = i + 1;
  let start = j;
  while (j < n && isNameByte(buf[j]!)) j++;
  if (j < n && buf[j] === 58) {
    j++;
    start = j;
    while (j < n && isNameByte(buf[j]!)) j++;
  }
  return { start, end: j };
}

/** Count one tag if it is a `c` (cell) or a `row`. */
function countOne(buf: Uint8Array, start: number, end: number, count: Count): void {
  const d = end < buf.length ? buf[end]! : 0;
  if (!isDelimiter(d)) return;
  const len = end - start;
  if (len === 1 && buf[start] === 99) count.cells++;
  else if (len === 3 && buf[start] === 114 && buf[start + 1] === 111 && buf[start + 2] === 119) count.rows++;
}

/** Count the `row` and `c` tags in a chunk of sheet XML (a prefix such as `x:` is allowed). A tag that may be cut by the end of the chunk is left for the next call. */
export function countTags(buf: Uint8Array, count: Count, final: boolean): number {
  const stop = final ? buf.length : Math.max(0, buf.length - 24);
  let i = 0;
  while (i < stop) {
    if (buf[i] !== 60) {
      i++;
      continue;
    }
    const { start, end } = tagName(buf, i);
    countOne(buf, start, end, count);
    i = Math.max(i + 1, end);
  }
  return stop;
}

/** Reads one sheet part as a stream, counting; says through `over` when it goes past the limits. Nothing of it is kept. */
function scanSheet(f: { name: string; ondata: unknown; start: () => void; terminate: () => void }, limits: SheetLimits, over: Set<string>): void {
  const count: Count = { rows: 0, cells: 0 };
  let seen = 0;
  let tail = new Uint8Array(0);
  let done = false;
  const finish = (isOver: boolean) => {
    if (done) return;
    done = true;
    if (isOver) over.add(f.name);
    try {
      f.terminate();
    } catch {
      /* already ended */
    }
  };
  f.ondata = (err: unknown, chunk: Uint8Array, final: boolean) => {
    if (done) return;
    if (err) return finish(false);
    seen += chunk.length;
    const joined = new Uint8Array(tail.length + chunk.length);
    joined.set(tail);
    joined.set(chunk, tail.length);
    const used = countTags(joined, count, final);
    tail = joined.slice(used);
    if (count.cells > limits.maxCells || count.rows > limits.maxRows || seen > MAX_SCAN_BYTES) finish(true);
    else if (final) finish(false);
  };
  f.start();
}

/** The sheet parts that hold more rows or cells than the limits. Only a sheet that could hold that many is read, and it is read as a stream. */
export function oversizeSheetParts(data: Uint8Array, limits: SheetLimits): Set<string> {
  const over = new Set<string>();
  try {
    const unzip = new Unzip();
    unzip.register(UnzipInflate);
    unzip.register(UnzipPassThrough);
    unzip.onfile = (f) => {
      if (!SHEET_PART.test(f.name)) return;
      if (typeof f.originalSize === "number" && f.originalSize < MIN_SCAN_BYTES) return;
      scanSheet(f as never, limits, over);
    };
    // Fed in small slices: one push of a whole archive would inflate a bomb's sheet entirely before the first count.
    for (let at = 0; at < data.length; at += SLICE) {
      unzip.push(data.subarray(at, Math.min(at + SLICE, data.length)), at + SLICE >= data.length);
    }
  } catch {
    /* an archive that cannot be read is silurus's to refuse */
  }
  return over;
}

/** The archive with each named sheet part replaced by an empty sheet; null when it cannot be done (a very large archive, or one that cannot be read). The named parts are never inflated. */
export function blankSheetParts(data: Uint8Array, parts: string[]): ArrayBuffer | null {
  try {
    const skip = new Set(parts);
    let total = 0;
    const files = unzipSync(data, {
      filter: (f) => {
        if (skip.has(f.name)) return false;
        total += f.originalSize;
        return total <= MAX_REWRITE_BYTES;
      },
    });
    if (total > MAX_REWRITE_BYTES) return null;
    const blank = strToU8(BLANK_SHEET);
    for (const p of parts) files[p] = blank;
    const zipped = zipSync(files, { level: 0 });
    return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
  } catch {
    return null;
  }
}
