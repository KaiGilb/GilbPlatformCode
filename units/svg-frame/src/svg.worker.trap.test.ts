// @vitest-environment node
// The worker's handler on a trap at the memory maximum: the answer is the too-big line, and nothing is thrown. (A small maximum, 16 MiB: see svgTrap.testkit.ts.)
import { describe, expect, it, vi } from "vitest";
import { ab, smallCapWasm, svg } from "../test/svgTrap.testkit";

vi.stubGlobal("self", { onmessage: null, postMessage: () => undefined });
const { answer, FONT_NAMES } = await import("./svg.worker");
const assets = () => ({ "resvg.wasm": smallCapWasm(), ...Object.fromEntries(FONT_NAMES.map((n) => [n, ab(`test/fixtures/fonts/${n}`)])) });

describe("the SVG worker at resvg's memory maximum", () => {
  it("a picture that needs more memory than the maximum is answered as too-big, with no throw", async () => {
    const big = svg(3000, 3000);
    const r = await answer({ op: "render", svg: big.buffer as ArrayBuffer, box: { width: 3000, height: 3000, dpr: 1, zoom: 1 }, assets: assets() });
    expect(r).toEqual({ ok: false, error: "too-big" });
  });
});
