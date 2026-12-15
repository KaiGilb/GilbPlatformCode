// Added in this unit (not in the app): the worker's two guards on the file, pinned by what the renderer is handed, and the limits pinned by their numbers.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PIXELS } from "@kaigilb/gilbplatformcode-svg-xml-kit";
import { HELD_MAX_BYTES, LIMIT_MS, MAX_DPR } from "./svg";

const renderMock = vi.fn();
vi.mock("./svgRender.resvg", async () => ({
  init: async () => undefined,
  render: (...a: unknown[]) => renderMock(...a),
  memoryBytes: () => 0,
  intrinsicSize: (await vi.importActual<typeof import("./svgRender.resvg")>("./svgRender.resvg")).intrinsicSize,
}));

import { answer } from "./svg.worker";

const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const BOX = { width: 800, height: 600, dpr: 1, zoom: 1 };
const ASSETS = { "resvg.wasm": new ArrayBuffer(8) };

beforeEach(() => {
  renderMock.mockReset();
  renderMock.mockImplementation(async (_b: Uint8Array, w: number, h: number) => ({ width: w, height: h, rgba: new Uint8ClampedArray(4) }));
});

describe("the SVG worker's guards", () => {
  it("takes the requiredFeatures attribute off before the renderer sees the file, and keeps the rest", async () => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><switch><g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Extensibility"/><rect width="100" height="100"/></switch></svg>`;
    await answer({ op: "render", svg: bytes(svg), box: BOX, assets: ASSETS });
    const given = new TextDecoder().decode(renderMock.mock.calls[0]![0] as Uint8Array);
    expect(given).not.toContain("requiredFeatures");
    expect(given).toContain('<rect width="100" height="100"/>');
  });
  it("hands the renderer the bounded bytes, not the file: a gzip is opened first", async () => {
    const { gzipSync } = await import("node:zlib");
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"/>';
    const gz = gzipSync(Buffer.from(svg));
    await answer({ op: "render", svg: gz.buffer.slice(gz.byteOffset, gz.byteOffset + gz.byteLength) as ArrayBuffer, box: BOX, assets: ASSETS });
    expect(new TextDecoder().decode(renderMock.mock.calls[0]![0] as Uint8Array)).toBe(svg);
  });
  it("pins the limits: 5 s a render, 16 million pixels, 256 MiB held, a pixel ratio of at most 3", () => {
    expect(LIMIT_MS).toBe(5000);
    expect(MAX_PIXELS).toBe(16_000_000);
    expect(HELD_MAX_BYTES).toBe(256 * 1024 * 1024);
    expect(MAX_DPR).toBe(3);
  });
});
