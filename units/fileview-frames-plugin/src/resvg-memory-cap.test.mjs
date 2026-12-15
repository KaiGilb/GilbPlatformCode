// @vitest-environment node
// The memory cap on resvg's wasm (scripts/resvg-memory-cap.mjs): the change is one section, every other byte stays, and the engine accepts the file.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { capMemory, capMemorySource, memoryOf, modificationNotice, RESVG_MEMORY_MAX_PAGES, sections } from "./resvg-memory-cap.mjs";

const root = path.resolve(import.meta.dirname, "..");  // the unit folder: its node_modules holds @resvg/resvg-wasm
const WASM = readFileSync(path.join(root, "node_modules/@resvg/resvg-wasm/index_bg.wasm"));

const leb = (n) => {
  const out = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return out;
};
const str = (s) => [...leb(s.length), ...Buffer.from(s)];
const section = (id, body) => [id, ...leb(body.length), ...body];
const module = (...secs) => new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, ...secs.flat()]);
const memBody = (...limits) => [...leb(limits.length), ...limits.flat()];

describe("capMemory on the real resvg wasm", () => {
  const capped = capMemory(WASM, RESVG_MEMORY_MAX_PAGES);

  it("the original has flag 0, 23 pages and no maximum; the result has flag 1 and the maximum", () => {
    expect(memoryOf(WASM)).toMatchObject({ flag: 0, min: 23, max: null });
    expect(memoryOf(capped)).toMatchObject({ flag: 1, min: 23, max: RESVG_MEMORY_MAX_PAGES });
  });

  it("every other section is byte-identical, in the same order", () => {
    const a = sections(WASM);
    const b = sections(capped);
    expect(b.map((s) => s.id)).toEqual(a.map((s) => s.id));
    a.forEach((s, i) => {
      if (s.id === 5) return;
      expect(Buffer.compare(WASM.subarray(s.start, s.end), Buffer.from(capped.subarray(b[i].start, b[i].end)))).toBe(0);
    });
    // The file grows by exactly the bytes the memory section gained.
    const mem = (bytes, ss) => ss.find((s) => s.id === 5).end - ss.find((s) => s.id === 5).start;
    expect(capped.length - WASM.length).toBe(mem(capped, b) - mem(WASM, a));
  });

  it("the engine accepts it, with the same exports and imports", () => {
    const x = new WebAssembly.Module(WASM);
    const y = new WebAssembly.Module(capped);
    expect(WebAssembly.Module.exports(y)).toEqual(WebAssembly.Module.exports(x));
    expect(WebAssembly.Module.imports(y)).toEqual(WebAssembly.Module.imports(x));
  });

  it("an instance cannot grow past the maximum: grow(1) at the maximum fails", async () => {
    const x = new WebAssembly.Module(capped);
    const imports = Object.fromEntries(WebAssembly.Module.imports(x).map((i) => [i.module, {}]));
    for (const i of WebAssembly.Module.imports(x)) imports[i.module][i.name] = i.kind === "function" ? () => 0 : undefined;
    const inst = await WebAssembly.instantiate(x, imports);
    const mem = inst.exports.memory;
    expect(mem.buffer.byteLength / 65536).toBe(23);
    expect(() => mem.grow(RESVG_MEMORY_MAX_PAGES)).toThrow(RangeError);
    expect(mem.grow(RESVG_MEMORY_MAX_PAGES - 23)).toBe(23);
    expect(() => mem.grow(1)).toThrow(RangeError);
  });

  it("the cap is at most 1.5 GiB and at least a 64 MiB step", () => {
    expect(RESVG_MEMORY_MAX_PAGES * 65536).toBeLessThanOrEqual(1.5 * 1024 ** 3);
    expect(RESVG_MEMORY_MAX_PAGES % 1024).toBe(0);
  });
});

describe("capMemory on small modules", () => {
  const type = section(1, [1, 0x60, 0, 0]);
  it("grows the section's size field across a LEB boundary (a maximum of 16384 pages takes three bytes)", () => {
    const m = module(type, section(5, memBody([0, 1])), section(10, [0]));
    const out = capMemory(m, 40000);
    expect(memoryOf(out)).toMatchObject({ flag: 1, min: 1, max: 40000 });
    expect(new Uint8Array(out.subarray(out.length - 3))).toEqual(new Uint8Array([10, 1, 0]));
    new WebAssembly.Module(out);
  });
  it("keeps an existing maximum that is already lower", () => {
    expect(memoryOf(capMemory(module(section(5, memBody([1, 2, 10]))), 100)).max).toBe(10);
    expect(memoryOf(capMemory(module(section(5, memBody([1, 2, ...leb(500)]))), 100)).max).toBe(100);
  });
  it("refuses an imported memory", () => {
    const imp = section(2, [1, ...str("env"), ...str("memory"), 2, 0, 1]);
    expect(() => capMemory(module(imp), 100)).toThrow(/imports its memory/);
  });
  it("is not fooled by an import whose name holds the bytes of a memory import", () => {
    const imp = section(2, [1, ...str("\x02\x00\x01"), ...str("f"), 0, 0]);
    const m = module(section(1, [1, 0x60, 0, 0]), imp, section(5, memBody([0, 1])));
    expect(memoryOf(capMemory(m, 100)).max).toBe(100);
  });
  it("refuses several memories, none, a maximum below the minimum, a cap below the minimum, shared memory, and non-wasm", () => {
    expect(() => capMemory(module(section(5, memBody([0, 1], [0, 1]))), 100)).toThrow(/one memory/);
    expect(() => capMemory(module(type), 100)).toThrow(/no memory section/);
    expect(() => capMemory(module(section(5, memBody([1, 5, 2]))), 100)).toThrow(/below its minimum/);
    expect(() => capMemory(module(section(5, memBody([0, 8]))), 4)).toThrow(/below the memory's minimum/);
    expect(() => capMemory(module(section(5, memBody([3, 1, 2]))), 100)).toThrow(/shared or 64-bit/);
    expect(() => capMemory(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 100)).toThrow(/not a wasm file/);
  });
});

describe("the notice prints the change itself (B24, F6)", () => {
  it("the notice contains the whole source of capMemory as it runs now (the engine's own text of the function), with its doc comment", () => {
    const notice = modificationNotice();
    expect(notice).toContain("export " + capMemory.toString());
    expect(capMemorySource()).toContain("export " + capMemory.toString());
    expect(capMemorySource()).toMatch(/^\/\*\*\n \* A copy of the wasm file/);
    expect(notice).toContain("maxPages");
    expect(notice.split("export function capMemory(")).toHaveLength(2);
  });
  it("a source the file does not hold is not made up: the text is read from the script file itself", () => {
    expect(capMemorySource()).toBe(readFileSync(path.join(root, "src/resvg-memory-cap.mjs"), "utf8").match(/\/\*\*\n \* A copy of the wasm file[\s\S]*?\n\}\n/)[0].trimEnd());
  });
});
