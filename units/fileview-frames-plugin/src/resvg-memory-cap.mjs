// resvg-memory-cap.mjs: sets the memory MAXIMUM in resvg's wasm file, at build time. Nothing else in the file changes.
//
// Why: resvg decodes a picture once per use (`<use>`, `<pattern>`, `<marker>`, a filter's feImage), so one allowed 50 MP picture used 30 times
// takes 4.2 GB (QA round 8, S1), and no count of ours can know every way the library repeats a decode. A memory maximum makes the cap
// absolute: when resvg asks for more, `memory.grow` fails, Rust's allocator aborts, the wasm traps and the worker is thrown away.
// resvg-wasm ships with `memory: min 23 pages, no maximum`; this makes it `min 23, max RESVG_MEMORY_MAX_PAGES` (a page is 64 KiB).
// The one changed byte range is the memory section (id 5): its flag, its maximum and its size field. resvg is MPL-2.0; the change, and this
// file as its source, are named on the licences page (scripts/licences-collect.mjs).
//
//   node scripts/resvg-memory-cap.mjs <in.wasm> <out.wasm> [pages]     writes the capped file and prints the maximum
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** The most memory resvg may have, in 64 KiB pages: 896 MiB. Chosen from what the allowed files need (see the B23b hand-back). */
export const RESVG_MEMORY_MAX_PAGES = 14336;

/**
 * The source text of `capMemory` (its doc comment and its body), read from THIS file, so the notice below can never describe a function other than the one that ran (B24, F6).
 * Throws when the function is not found, so a rename fails the build rather than shipping a notice with nothing in it.
 */
export function capMemorySource() {
  const text = readFileSync(fileURLToPath(import.meta.url), "utf8");
  const at = text.indexOf("\nexport function capMemory(") + 1; // the newline keeps this line's own quoted name from matching
  if (at < 1) throw new Error("resvg-memory-cap: capMemory is not in its own file");
  const end = text.indexOf("\n}\n", at);
  if (end < 0) throw new Error("resvg-memory-cap: the end of capMemory was not found");
  const doc = text.lastIndexOf("/**", at);
  return text.slice(doc < 0 ? at : doc, end + 2);
}

/**
 * The notice that ships with the wasm (dist LICENSE.txt and the /licences row of resvg): what was changed, plainly, and how. MPL-2.0 asks for the change to be stated
 * and for its source to be available: the change is this script's one function, described here and in full in scripts/resvg-memory-cap.mjs.
 */
export const modificationNotice = (pages = RESVG_MEMORY_MAX_PAGES) =>
  `CHANGED BY GILBAPP: the resvg wasm file shipped here was changed in ONE place: the maximum of its memory section. In @resvg/resvg-wasm 2.6.2 the memory is "minimum 23 pages, no maximum"; in the file shipped here it is "minimum 23 pages, maximum ${pages} pages" (${pages} x 64 KiB = ${(pages * 64) / 1024} MiB). Nothing else in the file is changed: every other byte is the same as in the package.\n` +
  `Why: one picture used many times in a drawing is decoded once per use, so a maximum is the only limit that holds however the library repeats it; past the maximum the wasm stops and the viewer says the picture is too big.\n` +
  `How (scripts/resvg-memory-cap.mjs, capMemory(wasmBytes, maxPages), run at build time; the function is printed below): it reads the wasm sections (LEB128 sizes), finds the memory section (id 5) and its one memory, sets the "has maximum" flag, writes the maximum, and rewrites the section's size. It refuses a module that imports its memory, has several memories, or already has a maximum below its minimum, and it changes no other byte. It uses the helpers in the same file (sections, memoryOf, readLimits, readLeb, leb) to read the file's sections. The whole of the function, copied from that file when this notice is made, follows:\n\n${capMemorySource()}\n\n` +
  `Source of the unmodified file: https://github.com/linebender/resvg (the wasm build: https://github.com/yisibl/resvg-js).`;

/** Reads an unsigned LEB128 at `at`: [value, next offset]. The values here fit 32 bits. */
function readLeb(b, at) {
  let value = 0;
  let shift = 0;
  for (let i = at; i < b.length; i++) {
    value += (b[i] & 0x7f) * 2 ** shift;
    if ((b[i] & 0x80) === 0) return [value, i + 1];
    shift += 7;
    if (shift > 35) break;
  }
  throw new Error("resvg-memory-cap: a LEB128 number is cut off or too long");
}

/** An unsigned LEB128, as bytes. */
function leb(n) {
  const out = [];
  do {
    let byte = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) byte |= 0x80;
    out.push(byte);
  } while (n > 0);
  return out;
}

/** Skips `limits` (flag, min, optional max) at `at`: [flag, min, max|null, next offset]. */
function readLimits(b, at) {
  const [flag, a] = readLeb(b, at);
  const [min, c] = readLeb(b, a);
  if ((flag & 1) === 0) return [flag, min, null, c];
  const [max, d] = readLeb(b, c);
  return [flag, min, max, d];
}

/** The sections of a wasm module: [{ id, start (of the id byte), bodyStart, end }]. */
export function sections(b) {
  if (b.length < 8 || b[0] !== 0 || b[1] !== 0x61 || b[2] !== 0x73 || b[3] !== 0x6d) throw new Error("resvg-memory-cap: not a wasm file");
  const out = [];
  let at = 8;
  while (at < b.length) {
    const [size, bodyStart] = readLeb(b, at + 1);
    const end = bodyStart + size;
    if (end > b.length) throw new Error("resvg-memory-cap: a section runs past the end of the file");
    out.push({ id: b[at], start: at, bodyStart, end });
    at = end;
  }
  return out;
}

/** True when the import section brings a memory in (kind 2). Walks every import entry, so a name that happens to hold the byte 2 is not mistaken. */
function importsMemory(b, s) {
  let [count, at] = readLeb(b, s.bodyStart);
  for (; count > 0; count--) {
    for (let k = 0; k < 2; k++) {
      const [len, next] = readLeb(b, at);
      at = next + len;
    }
    const kind = b[at++];
    if (kind === 0) at = readLeb(b, at)[1]; // function: type index
    else if (kind === 1) at = readLimits(b, at + 1)[3]; // table: reference type, limits
    else if (kind === 2) return true;
    else if (kind === 3) at += 2; // global: value type, mutability
    else if (kind === 4) at = readLeb(b, at + 1)[1]; // tag: attribute, type index
    else throw new Error(`resvg-memory-cap: an import of unknown kind ${kind}`);
  }
  return false;
}

/** What the module's one memory declares: { flag, min, max } (max is null when none). Throws when it is not exactly one defined memory. */
export function memoryOf(wasmBytes) {
  const b = wasmBytes;
  const all = sections(b);
  const imports = all.find((s) => s.id === 2);
  if (imports && importsMemory(b, imports)) throw new Error("resvg-memory-cap: the module imports its memory; a maximum written here would not bind it");
  const mem = all.filter((s) => s.id === 5);
  if (mem.length !== 1) throw new Error("resvg-memory-cap: the module has no memory section");
  const [count, at] = readLeb(b, mem[0].bodyStart);
  if (count !== 1) throw new Error(`resvg-memory-cap: expected one memory, found ${count}`);
  const [flag, min, max, next] = readLimits(b, at);
  if (next !== mem[0].end) throw new Error("resvg-memory-cap: the memory section holds more than its one memory");
  return { flag, min, max, section: mem[0], limitsAt: at };
}

/**
 * A copy of the wasm file whose one memory has the maximum `maxPages` (64 KiB pages). Every byte outside the memory section is unchanged.
 * Refuses: an imported memory, more than one memory, a shared or 64-bit memory, a maximum below the minimum, `maxPages` below the minimum.
 * An existing maximum that is lower than `maxPages` is kept (the cap never raises a limit).
 */
export function capMemory(wasmBytes, maxPages) {
  const b = wasmBytes instanceof Uint8Array ? wasmBytes : new Uint8Array(wasmBytes);
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 65536) throw new Error("resvg-memory-cap: maxPages must be a whole number from 1 to 65536");
  const m = memoryOf(b);
  if (m.flag !== 0 && m.flag !== 1) throw new Error(`resvg-memory-cap: memory flag ${m.flag} (shared or 64-bit) is not handled`);
  if (m.max !== null && m.max < m.min) throw new Error("resvg-memory-cap: the memory's maximum is already below its minimum");
  if (maxPages < m.min) throw new Error(`resvg-memory-cap: ${maxPages} pages is below the memory's minimum of ${m.min}`);
  const max = m.max === null ? maxPages : Math.min(m.max, maxPages);
  const body = [...leb(1), 1, ...leb(m.min), ...leb(max)];
  const section = [5, ...leb(body.length), ...body];
  const out = new Uint8Array(m.section.start + section.length + (b.length - m.section.end));
  out.set(b.subarray(0, m.section.start), 0);
  out.set(section, m.section.start);
  out.set(b.subarray(m.section.end), m.section.start + section.length);
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [input, output, pages] = process.argv.slice(2);
  if (!input || !output) {
    console.error("usage: node scripts/resvg-memory-cap.mjs <in.wasm> <out.wasm> [pages]");
    process.exit(1);
  }
  const out = capMemory(readFileSync(input), pages ? Number(pages) : RESVG_MEMORY_MAX_PAGES);
  writeFileSync(output, out);
  const m = memoryOf(out);
  console.log(`memory: min ${m.min} pages, max ${m.max} pages (${(m.max * 64) / 1024} MiB); ${out.length} bytes`);
}
