// @vitest-environment jsdom
// The PowerPoint viewer's own logic, with silurus replaced by a small fake (silurus itself is proved in real browsers by scripts/meter/fileview-office-proof.mjs).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Opts = Record<string, unknown> & { onVisibleSlideChange?: (top: number, total: number, complete: boolean) => void; onScaleChange?: (s: number) => void; onError?: (e: Error) => void };
const world = vi.hoisted(() => ({ instances: [] as unknown[], slides: 5, loadError: null as unknown }));

vi.mock("@kaigilb/gilbplatformcode-office-frame-kit/shim", () => ({ resolver: { allow: () => "blob:wasm", allowed: () => [] } }));
vi.mock("@silurus/ooxml/pptx", () => {
  class FakeViewer {
    scale = 1;
    slideCount = 0;
    calls: string[] = [];
    el: HTMLElement;
    opts: Opts;
    constructor(el: HTMLElement, opts: Opts) {
      this.el = el;
      this.opts = opts;
      world.instances.push(this);
    }
    get visibleSlideCount() {
      return this.slideCount;
    }
    async load() {
      if (world.loadError) throw world.loadError;
      this.slideCount = world.slides;
      const c = this.el.ownerDocument.createElement("canvas");
      c.width = 200;
      this.el.appendChild(c);
    }
    fitWidth() {
      this.scale = 2.2;
    }
    getScale() {
      return this.scale;
    }
    setScale(s: number) {
      this.scale = s;
      this.opts.onScaleChange?.(s);
    }
    scrollToSlide(i: number) {
      this.calls.push("slide:" + i);
      this.opts.onVisibleSlideChange?.(i, this.slideCount, true);
    }
    async findText(q: string) {
      return q === "x" ? [{ matchIndex: 0 }] : [];
    }
    async findNext() {
      return { matchIndex: 0 };
    }
    async findPrev() {
      return { matchIndex: 0 };
    }
    clearFind() {}
  }
  return { PptxScrollViewer: FakeViewer };
});

import start from "./powerpoint";
import type { OfficeHost } from "@kaigilb/gilbplatformcode-office-frame-kit/host";

type Fake = { opts: Opts; scale: number; calls: string[] };
const viewers = () => world.instances as Fake[];

function makeHost() {
  const sent: Array<Record<string, unknown>> = [];
  let cmd: ((n: string, v?: number | string | boolean) => void) | null = null;
  const root = document.createElement("div");
  document.body.appendChild(root);
  const host: OfficeHost = {
    file: new Uint8Array([1, 2, 3]).buffer,
    name: "t.pptx",
    root,
    send: (m) => void sent.push(m),
    assets: { "pptx_parser_bg.wasm": new ArrayBuffer(8) },
    theme: {},
    onTheme: () => undefined,
    onCmd: (f) => void (cmd = f),
    need: async () => null,
  };
  return { host, sent, cmd: (n: string, v?: number | string | boolean) => cmd?.(n, v), last: (type: string) => [...sent].reverse().find((m) => m.type === type) };
}
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  world.instances.length = 0;
  world.slides = 5;
  world.loadError = null;
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  document.body.innerHTML = "";
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("powerpoint.ts", () => {
  it.each([
    ["encrypted", "locked"],
    ["unsupported-encryption", "locked"],
    ["not-ooxml", "unreadable"],
    ["ooxml-resource-limit", "too-big"],
    ["ooxml-decoded-image-limit", "too-big"],
  ])("a deck silurus refuses with %s is shown as %s", async (code, want) => {
    world.loadError = Object.assign(new Error("x"), { code });
    const h = makeHost();
    await start(h.host);
    expect(h.sent).toEqual([{ type: "error", code: want }]);
  });

  it("opens silurus with the text layer on, hidden slides skipped, media playback off and no TIFF part (a slide with a TIFF is not drawn with it)", async () => {
    const h = makeHost();
    await start(h.host);
    expect(viewers()[0]!.opts).toMatchObject({ enableTextSelection: true, hiddenSlideMode: "skip", enableMediaPlayback: false, wasmUrl: "blob:wasm", gap: 16 });
    expect(viewers()[0]!.opts.tiff).toBeUndefined();
  });

  it("fits the width but never above 1.5 times, and sends slide, slides and scale with shown", async () => {
    const h = makeHost();
    await start(h.host);
    expect(viewers()[0]!.scale).toBe(1.5);
    expect(h.last("shown")).toEqual({ type: "shown", state: { slide: 1, slides: 5, scale: 1.5 } });
  });

  it("goes to a slide by number (1-based), clamped to the deck", async () => {
    const h = makeHost();
    await start(h.host);
    h.cmd("slide", 3);
    h.cmd("slide", 99);
    h.cmd("slide", -4);
    await tick(150);
    expect(viewers()[0]!.calls).toEqual(["slide:2", "slide:4", "slide:0"]);
    expect(h.last("state")).toMatchObject({ state: { slide: 1, slides: 5 } });
  });

  it("zooms by steps, fits the width again on Fit width and finds", async () => {
    const h = makeHost();
    await start(h.host);
    h.cmd("zoom", 1);
    await tick(150);
    expect(h.last("state")).toMatchObject({ state: { scale: 2 } });
    h.cmd("fit");
    await tick(150);
    expect(viewers()[0]!.scale).toBe(1.5);
    h.cmd("find", "x");
    await tick(150);
    expect(h.last("state")).toMatchObject({ state: { matches: 1, match: 1 } });
  });

  describe("source", () => {
    const code = readFileSync(path.resolve(__dirname, "powerpoint.ts"), "utf8");
    const bare = code.replace(/\/\/.*$/gm, "");
    it("imports the resolver's shim before the library", () => {
      const imports = code.split("\n").filter((l) => l.startsWith("import "));
      expect(imports[0]).toContain('"@kaigilb/gilbplatformcode-office-frame-kit/shim"');
      expect(imports.findIndex((l) => l.includes("@silurus/ooxml"))).toBeGreaterThan(0);
    });
    it("asks for no web font and no address, and plays nothing", () => {
      expect(bare).not.toMatch(/\bfonts\s*:/);
      expect(bare).not.toMatch(/googleFonts|fontFiles|fontCss|fontResolver/);
      expect(bare).not.toMatch(/\bfetch\s*\(|new\s+Worker\s*\(|https?:\/\/|\beval\s*\(|new\s+Function\s*\(/);
      expect(bare).toMatch(/enableMediaPlayback:\s*false/);
      expect(bare).not.toMatch(/ooxml\/tiff/);
    });
    it("has the slide commands and no page command", () => {
      // "slide" is the case of the shared part's `spec.noun` (office/scrollFrame.ts), which powerpoint.ts sets to "slide".
      const shared = readFileSync(path.join(path.dirname(createRequire(import.meta.url).resolve("@kaigilb/gilbplatformcode-office-frame-kit/package.json")), "src", "scrollFrame.ts"), "utf8");
      expect(bare).toContain('noun: "slide"');
      expect(shared).toContain("case c.spec.noun");
      for (const c of ["zoom", "fit", "find", "findNext", "findPrev", "findClose"]) expect(shared).toContain(`case "${c}"`);
      expect(bare).not.toContain('case "page"');
      expect(shared).not.toContain('case "page"');
    });
  });
});
