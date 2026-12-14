// @vitest-environment node
// What a freshly made worker does for the next file after a trap: it starts its own wasm (here with a 16 MiB maximum), draws an ordinary file,
// and reports how much memory it holds (the frame stops a worker over 256 MiB). One instance per file, so this file never saw the trap.
import { describe, expect, it, vi } from "vitest";
import { ab, SMALL_CAP_PAGES, smallCapWasm, svg } from "../test/svgTrap.testkit";

vi.stubGlobal("self", { onmessage: null, postMessage: () => undefined });
const { answer, FONT_NAMES } = await import("./svg.worker");

describe("a fresh SVG worker", () => {
  it("draws an ordinary file, and its wasmBytes is the memory it holds, within the maximum", async () => {
    const assets = { "resvg.wasm": smallCapWasm(), ...Object.fromEntries(FONT_NAMES.map((n) => [n, ab(`test/fixtures/fonts/${n}`)])) };
    const r = await answer({ op: "render", svg: svg(100, 100).buffer as ArrayBuffer, box: { width: 100, height: 100, dpr: 1, zoom: 1 }, assets });
    expect(r).toMatchObject({ ok: true, width: 100, height: 100 });
    if (!r.ok) return;
    expect(r.wasmBytes).toBeGreaterThan(1024 * 1024);
    expect(r.wasmBytes).toBeLessThanOrEqual(SMALL_CAP_PAGES * 65536);
  });
});
