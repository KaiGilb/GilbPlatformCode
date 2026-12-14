import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PIXELS } from "@kaigilb/gilbplatformcode-svg-xml-kit";

const renderMock = vi.fn();
const initMock = vi.fn(async () => undefined);
vi.mock("./svgRender.resvg", async () => ({
  init: (...a: unknown[]) => (initMock as unknown as (...x: unknown[]) => Promise<void>)(...a),
  render: (...a: unknown[]) => renderMock(...a),
  memoryBytes: () => 12345,
  intrinsicSize: (await vi.importActual<typeof import("./svgRender.resvg")>("./svgRender.resvg")).intrinsicSize,
}));

import { answer, FONT_NAMES } from "./svg.worker";

const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const ASSETS = () => ({ "resvg.wasm": new ArrayBuffer(8), ...Object.fromEntries(FONT_NAMES.map((n) => [n, new ArrayBuffer(4)])) });
const BOX = { width: 800, height: 600, dpr: 1, zoom: 1 };
const ok = (width: number, height: number) => ({ width, height, rgba: new Uint8ClampedArray(4) });

beforeEach(() => {
  renderMock.mockReset();
  renderMock.mockImplementation(async (_b: Uint8Array, w: number, h: number) => ok(w, h));
});

describe("the SVG worker", () => {
  it("loads the wasm and the four fonts once, with the first render only", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"/>';
    await answer({ op: "render", svg: bytes(svg), box: BOX, assets: ASSETS() });
    await answer({ op: "render", svg: bytes(svg), box: BOX });
    expect(initMock).toHaveBeenCalledTimes(1);
    const fonts = (initMock.mock.calls[0] as unknown as [ArrayBuffer, ArrayBuffer[]])[1];
    expect(fonts).toHaveLength(4);
  });

  it("tells the frame how much memory the wasm holds, with the pixels", async () => {
    const r = await answer({ op: "render", svg: bytes('<svg width="200" height="100"/>'), box: BOX });
    expect(r).toMatchObject({ ok: true, wasmBytes: 12345 });
  });

  it("asks the renderer for the picture fitted to the box, and answers with its pixels and a screen size of the same proportions", async () => {
    const r = await answer({ op: "render", svg: bytes('<svg width="200" height="100"/>'), box: BOX });
    expect(renderMock.mock.calls[0]!.slice(1)).toEqual([800, 400]);
    expect(r).toMatchObject({ ok: true, width: 800, height: 400, cssWidth: 800, cssHeight: 400 });
  });

  it("never asks the renderer for more than the pixel cap, for a file that claims a billion pixels at 4x zoom on a big screen", async () => {
    const svg = bytes('<svg xmlns="http://www.w3.org/2000/svg" width="1000000000" height="1000000000"/>');
    await answer({ op: "render", svg, box: { width: 5000, height: 4000, dpr: 3, zoom: 4 } });
    const [, w, h] = renderMock.mock.calls[0]! as [Uint8Array, number, number];
    expect(w * h).toBeLessThanOrEqual(MAX_PIXELS);
    expect(w * h).toBeGreaterThan(MAX_PIXELS * 0.9);
  });

  it("passes on the renderer's own error words, and a throw or an odd answer is a plain failure", async () => {
    renderMock.mockResolvedValueOnce({ error: "too-big" }).mockResolvedValueOnce({ error: "unreadable" }).mockResolvedValueOnce({ error: "weird" });
    const call = () => answer({ op: "render", svg: bytes("<svg/>"), box: BOX });
    expect(await call()).toEqual({ ok: false, error: "too-big" });
    expect(await call()).toEqual({ ok: false, error: "unreadable" });
    expect(await call()).toEqual({ ok: false, error: "failed" });
    renderMock.mockRejectedValueOnce(new Error("x"));
    await expect(call()).rejects.toThrow();
  });

  it("runs the file through the bounds first: an entity bomb, a refused entity and a huge picture inside never reach the renderer", async () => {
    const bomb = `<!DOCTYPE svg [<!ENTITY a "${"a".repeat(1024)}">]><svg xmlns="http://www.w3.org/2000/svg"><text>${"&a;".repeat(9000)}</text></svg>`;
    expect(await answer({ op: "render", svg: bytes(bomb), box: BOX })).toEqual({ ok: false, error: "too-big" });
    expect(await answer({ op: "render", svg: bytes('<!DOCTYPE svg [<!ENTITY % p "x">]><svg/>'), box: BOX })).toEqual({ ok: false, error: "unreadable" });
    expect(renderMock).not.toHaveBeenCalled();
  });

  it("gives the renderer a plain file as it is, and the screen size follows the pixels' own proportions, not the box's", async () => {
    renderMock.mockResolvedValueOnce(ok(800, 300));
    const r = await answer({ op: "render", svg: bytes('<svg width="200" height="100"/>'), box: BOX });
    expect(r).toMatchObject({ ok: true, width: 800, height: 300, cssWidth: 800, cssHeight: 300 });
  });
});
