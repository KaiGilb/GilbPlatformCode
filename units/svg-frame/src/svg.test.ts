import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import start, { createDrawer, fetchFaces, HELD_MAX_BYTES, LIMIT_MS, MAX_DPR, ZOOM_STEPS, type SvgHost } from "./svg";

/** A worker that answers when told to, or never. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  terminated = false;
  posted: Array<{ msg: Record<string, unknown>; transfer: Transferable[] }> = [];
  url: string;
  constructor(url: string) {
    this.url = url;
    FakeWorker.all.push(this);
  }
  postMessage(msg: Record<string, unknown>, transfer: Transferable[] = []) {
    this.posted.push({ msg, transfer });
    // Transferring empties the buffer, as a real worker does.
    for (const t of transfer) if (Object.prototype.toString.call(t) === "[object ArrayBuffer]") structuredClone(t, { transfer: [t] });
    FakeWorker.onPost?.(this);
  }
  terminate() {
    this.terminated = true;
  }
  answer(data: unknown) {
    this.onmessage?.({ data } as MessageEvent);
  }
  static onPost: ((w: FakeWorker) => void) | null = null;
}

const GOOD = { ok: true, width: 40, height: 20, cssWidth: 40, cssHeight: 20, rgba: new ArrayBuffer(40 * 20 * 4), wasmBytes: 20 * 1024 * 1024 };
const hostFor = (extra: Partial<SvgHost> = {}) => {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const cmds: Array<(n: string, v?: number | string | boolean) => void> = [];
  const send = vi.fn();
  const host: SvgHost = {
    file: new TextEncoder().encode("<svg/>").buffer as ArrayBuffer,
    name: "a.svg",
    root,
    send,
    assets: { worker: new ArrayBuffer(4), "resvg.wasm": new ArrayBuffer(8), "LiberationSans-Regular.ttf": new ArrayBuffer(2) },
    need: vi.fn(async () => new ArrayBuffer(3)),
    onCmd: (f) => void cmds.push(f),
    ...extra,
  };
  return { host, root, send, cmd: (n: string, v?: number) => cmds.forEach((f) => f(n, v)) };
};

beforeEach(() => {
  vi.useFakeTimers();
  FakeWorker.all = [];
  FakeWorker.onPost = null;
  vi.stubGlobal("Worker", FakeWorker);
  URL.createObjectURL = vi.fn(() => "blob:fake");
  URL.revokeObjectURL = vi.fn();
  vi.stubGlobal("ImageData", class { data: Uint8ClampedArray; width: number; height: number; constructor(data: Uint8ClampedArray, width: number, height: number) { this.data = data; this.width = width; this.height = height; } });
  HTMLCanvasElement.prototype.getContext = (() => ({ putImageData: vi.fn() })) as never;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.body.textContent = "";
});

const BOX = { width: 800, height: 600, dpr: 1, zoom: 1 };

describe("the SVG viewer after a trap at resvg's memory maximum, and after a big render", () => {
  it("a worker that says too-big (the trap) is stopped, the next render gets a NEW worker with the wasm and the fonts, and an ordinary file draws", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const first = drawer.draw(BOX);
    FakeWorker.all[0]!.answer({ ok: false, error: "too-big" });
    expect(await first).toBe("too-big");
    expect(FakeWorker.all[0]!.terminated).toBe(true);
    const second = drawer.draw(BOX);
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeWorker.all[1]).not.toBe(FakeWorker.all[0]);
    expect(Object.keys(FakeWorker.all[1]!.posted[0]!.msg.assets as object)).toEqual(["resvg.wasm", "LiberationSans-Regular.ttf"]);
    FakeWorker.all[1]!.answer(GOOD);
    expect(await second).toEqual(GOOD);
    expect(FakeWorker.all[1]!.terminated).toBe(false);
  });

  it("a worker whose own error event fires (an uncaught trap) is stopped too, and the next render has a new one", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const first = drawer.draw(BOX);
    FakeWorker.all[0]!.onerror?.();
    expect(await first).toBe("failed");
    expect(FakeWorker.all[0]!.terminated).toBe(true);
    void drawer.draw(BOX);
    expect(FakeWorker.all).toHaveLength(2);
  });

  it("a worker whose wasm memory passed 256 MiB is stopped after its picture is drawn (it would hold the memory), and the next zoom starts a new one", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const big = { ...GOOD, wasmBytes: HELD_MAX_BYTES + 1 };
    const first = drawer.draw(BOX);
    FakeWorker.all[0]!.answer(big);
    expect(await first).toEqual(big);
    expect(FakeWorker.all[0]!.terminated).toBe(true);
    const second = drawer.draw({ ...BOX, zoom: 2 });
    expect(FakeWorker.all).toHaveLength(2);
    FakeWorker.all[1]!.answer(GOOD);
    expect(await second).toEqual(GOOD);
  });

  it("a worker at exactly 256 MiB is kept", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const first = drawer.draw(BOX);
    FakeWorker.all[0]!.answer({ ...GOOD, wasmBytes: HELD_MAX_BYTES });
    await first;
    expect(FakeWorker.all[0]!.terminated).toBe(false);
  });
});

describe("the SVG viewer's time limit", () => {
  it("stops a worker that never answers and says slow, well within 6 seconds", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const pending = drawer.draw(BOX);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 1);
    expect(await pending).toBe("slow");
    expect(LIMIT_MS).toBeLessThan(6000);
    expect(FakeWorker.all[0]!.terminated).toBe(true);
  });

  it("does not stop a worker that answers in time", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const pending = drawer.draw(BOX);
    FakeWorker.all[0]!.answer(GOOD);
    expect(await pending).toEqual(GOOD);
    await vi.advanceTimersByTimeAsync(LIMIT_MS * 3);
    expect(FakeWorker.all[0]!.terminated).toBe(false);
  });

  it("keeps the worker for the next render (it holds the wasm), and starts a new one after one was stopped", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const first = drawer.draw(BOX);
    FakeWorker.all[0]!.answer(GOOD);
    await first;
    const second = drawer.draw({ ...BOX, zoom: 2 });
    expect(FakeWorker.all).toHaveLength(1);
    expect(FakeWorker.all[0]!.posted[1]!.msg.assets).toBeUndefined();
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 1);
    expect(await second).toBe("slow");
    const third = drawer.draw(BOX);
    expect(FakeWorker.all).toHaveLength(2);
    expect(Object.keys(FakeWorker.all[1]!.posted[0]!.msg.assets as object)).toEqual(["resvg.wasm", "LiberationSans-Regular.ttf"]);
    FakeWorker.all[1]!.answer(GOOD);
    expect(await third).toEqual(GOOD);
    // The frame's own copy of the file and the wasm was never emptied by a transfer.
    expect(host.file.byteLength).toBeGreaterThan(0);
    expect(host.assets["resvg.wasm"]!.byteLength).toBe(8);
  });

  it("sends the worker a copy of the file for every render: the frame's own bytes are never emptied by a transfer", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const size = host.file.byteLength;
    const first = drawer.draw(BOX);
    const sent = FakeWorker.all[0]!.posted[0]!;
    expect((sent.msg.svg as ArrayBuffer).byteLength).toBe(0);
    expect(sent.transfer).toContain(sent.msg.svg);
    expect(host.file.byteLength).toBe(size);
    FakeWorker.all[0]!.answer(GOOD);
    await first;
    const second = drawer.draw({ ...BOX, zoom: 2 });
    expect(FakeWorker.all[0]!.posted[1]!.msg.svg).not.toBe(host.file);
    expect(host.file.byteLength).toBe(size);
    FakeWorker.all[0]!.answer(GOOD);
    await second;
  });

  it("gives the worker's blob address back (revokes it) when the worker is stopped, whether by the time limit, an error or stop()", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const slow = drawer.draw(BOX);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 1);
    expect(await slow).toBe("slow");
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenLastCalledWith("blob:fake");
    const next = drawer.draw(BOX);
    drawer.stop();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
    FakeWorker.all[1]!.answer(GOOD);
    await next;
  });

  it("maps the worker's error words, a worker error and a worker that cannot start", async () => {
    const { host } = hostFor();
    const drawer = createDrawer(host);
    const a = drawer.draw(BOX);
    FakeWorker.all[0]!.answer({ ok: false, error: "too-big" });
    expect(await a).toBe("too-big");
    const b = drawer.draw(BOX);
    FakeWorker.all[1]!.answer({ ok: false, error: "unreadable" });
    expect(await b).toBe("unreadable");
    const c = drawer.draw(BOX);
    FakeWorker.all[2]!.onerror?.();
    expect(await c).toBe("failed");
    const d = drawer.draw(BOX);
    FakeWorker.all[3]!.answer("junk");
    expect(await d).toBe("failed");
    vi.stubGlobal("Worker", class { constructor() { throw new Error("no"); } });
    expect(await drawer.draw(BOX)).toBe("failed");
  });
});

/** Let the viewer's first draw reach the worker, then answer it. */
const answerNext = async (data: unknown, n = FakeWorker.all.length - 1) => {
  await vi.advanceTimersByTimeAsync(0);
  FakeWorker.all[n]!.answer(data);
  await vi.advanceTimersByTimeAsync(0);
};

describe("the SVG viewer", () => {
  it("draws a canvas at the picture's screen size, tells the frame it is shown, and counts at most MAX_DPR pixels per CSS pixel", async () => {
    vi.stubGlobal("devicePixelRatio", 5);
    const { host, root, send } = hostFor();
    await start(host);
    await answerNext(GOOD);
    const c = root.querySelector("canvas")!;
    expect(c.width).toBe(40);
    expect(c.style.width).toBe("40px");
    expect(send).toHaveBeenCalledWith({ type: "shown" });
    const box = FakeWorker.all[0]!.posted[0]!.msg.box as { dpr: number };
    expect(box.dpr).toBe(MAX_DPR);
  });

  it("sends slow when the first picture takes too long, and nothing is shown", async () => {
    const { host, root, send } = hostFor();
    await start(host);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 1);
    expect(send).toHaveBeenCalledWith({ type: "error", code: "slow" });
    expect(send).not.toHaveBeenCalledWith({ type: "shown" });
    expect(root.querySelector("canvas")).toBeNull();
  });

  it("sends the worker's own error words for the first picture", async () => {
    const { host, send } = hostFor();
    await start(host);
    await answerNext({ ok: false, error: "unreadable" });
    expect(send).toHaveBeenCalledWith({ type: "error", code: "unreadable" });
  });

  it("zoom draws again at the new size and keeps the last picture until the new one is there", async () => {
    const { host, root, cmd } = hostFor();
    await start(host);
    await answerNext(GOOD);
    const first = root.querySelector("canvas")!;
    cmd("zoom", 1);
    await vi.advanceTimersByTimeAsync(0);
    const zoomIn = FakeWorker.all[0]!.posted[1]!.msg.box as { zoom: number };
    expect(zoomIn.zoom).toBe(ZOOM_STEPS[ZOOM_STEPS.indexOf(1) + 1]);
    expect(root.querySelector("canvas")).toBe(first);
    await answerNext({ ...GOOD, width: 80, cssWidth: 80 }, 0);
    const second = root.querySelector("canvas")!;
    expect(second).not.toBe(first);
    expect(root.querySelectorAll("canvas")).toHaveLength(1);
    expect(second.width).toBe(80);
    cmd("fit");
    await vi.advanceTimersByTimeAsync(0);
    expect((FakeWorker.all[0]!.posted[2]!.msg.box as { zoom: number }).zoom).toBe(1);
  });

  it("a zoom that takes too long keeps the picture, says so quietly, and goes back to the zoom it was drawn at", async () => {
    const { host, root, send, cmd } = hostFor();
    await start(host);
    await answerNext(GOOD);
    const first = root.querySelector("canvas")!;
    cmd("zoom", 1);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 1);
    expect(root.querySelector("canvas")).toBe(first);
    expect(root.querySelector(".quiet")?.textContent).toBe("This picture takes too long to draw here.");
    expect(send).not.toHaveBeenCalledWith({ type: "error", code: "slow" });
    cmd("zoom", -1);
    await vi.advanceTimersByTimeAsync(0);
    const worker = FakeWorker.all[1]!;
    expect((worker.posted[0]!.msg.box as { zoom: number }).zoom).toBe(ZOOM_STEPS[ZOOM_STEPS.indexOf(1) - 1]);
  });

  it("a zoom that is asked for while a picture is drawing runs once, after it", async () => {
    const { host, cmd } = hostFor();
    await start(host);
    await vi.advanceTimersByTimeAsync(0);
    cmd("zoom", 1);
    cmd("zoom", 1);
    await answerNext(GOOD, 0);
    expect(FakeWorker.all[0]!.posted).toHaveLength(2);
    expect((FakeWorker.all[0]!.posted[1]!.msg.box as { zoom: number }).zoom).toBe(ZOOM_STEPS[ZOOM_STEPS.indexOf(1) + 2]);
  });

  it("says failed when the app gave it no worker code", async () => {
    const { host, send } = hostFor({ assets: {} });
    await start(host);
    expect(send).toHaveBeenCalledWith({ type: "error", code: "failed" });
  });
});

const withText = (inner: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`).buffer as ArrayBuffer;

describe("the SVG viewer's fonts (B18 Part 1): the frame asks only for the faces the text needs", () => {
  it("a picture with no text asks for no font, and goes on to draw", async () => {
    const { host } = hostFor({ file: withText("<rect/>"), assets: { worker: new ArrayBuffer(4), "resvg.wasm": new ArrayBuffer(8) } });
    await start(host);
    await vi.advanceTimersByTimeAsync(0);
    expect(host.need).not.toHaveBeenCalled();
    expect(FakeWorker.all[0]!.posted).toHaveLength(1);
    expect(Object.keys(FakeWorker.all[0]!.posted[0]!.msg.assets as object)).toEqual(["resvg.wasm"]);
  });

  it("plain text asks for Regular only, and the worker is given it", async () => {
    const { host } = hostFor({ file: withText("<text>a</text>"), assets: { worker: new ArrayBuffer(4), "resvg.wasm": new ArrayBuffer(8) } });
    await start(host);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.mocked(host.need).mock.calls.map((c) => c[0])).toEqual(["LiberationSans-Regular.ttf"]);
    expect(Object.keys(FakeWorker.all[0]!.posted[0]!.msg.assets as object)).toEqual(["resvg.wasm", "LiberationSans-Regular.ttf"]);
  });

  it("bold and italic text asks for all four, and the worker is given all four", async () => {
    const { host } = hostFor({ file: withText('<text font-weight="bold" font-style="italic">a</text>'), assets: { worker: new ArrayBuffer(4), "resvg.wasm": new ArrayBuffer(8) } });
    await start(host);
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 1);
    expect(vi.mocked(host.need).mock.calls.map((c) => c[0])).toEqual(["LiberationSans-Regular.ttf", "LiberationSans-Bold.ttf", "LiberationSans-Italic.ttf", "LiberationSans-BoldItalic.ttf"]);
    expect(Object.keys(FakeWorker.all[0]!.posted[0]!.msg.assets as object)).toHaveLength(5);
  });

  it("a face the app does not give is left out; a missing Regular is a failure (the text would not show)", async () => {
    const bold = hostFor({ file: withText('<text font-weight="bold">a</text>'), need: vi.fn(async (n: string) => (n.endsWith("Bold.ttf") ? null : new ArrayBuffer(3))) });
    expect(await fetchFaces(bold.host)).toBe(true);
    expect(Object.keys(bold.host.assets)).toContain("LiberationSans-Regular.ttf");
    expect(Object.keys(bold.host.assets)).not.toContain("LiberationSans-Bold.ttf");
    const none = hostFor({ file: withText("<text>a</text>"), need: vi.fn(async () => null) });
    await start(none.host);
    expect(none.send).toHaveBeenCalledWith({ type: "error", code: "failed" });
    const thrown = hostFor({ file: withText("<text>a</text>"), need: vi.fn(async () => { throw new Error("x"); }) });
    expect(await fetchFaces(thrown.host)).toBe(false);
  });
});

describe("the SVG viewer's steps and resize (B18 Part 3)", () => {
  it("the zoom steps end at 4 times the fitted picture, and zooming in past the top stays there", async () => {
    expect(ZOOM_STEPS).toEqual([0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4]);
    const { host, cmd } = hostFor();
    await start(host);
    await answerNext(GOOD);
    for (let i = 0; i < 12; i++) {
      cmd("zoom", 1);
      await answerNext(GOOD, 0);
    }
    const zooms = FakeWorker.all[0]!.posted.map((p) => (p.msg.box as { zoom: number }).zoom);
    expect(Math.max(...zooms)).toBe(4);
    expect(zooms[zooms.length - 1]).toBe(4);
  });

  it("a resize draws again once, 200 ms after the last resize (not for each one)", async () => {
    const { host } = hostFor();
    await start(host);
    await answerNext(GOOD);
    expect(FakeWorker.all[0]!.posted).toHaveLength(1);
    window.dispatchEvent(new Event("resize"));
    await vi.advanceTimersByTimeAsync(100);
    window.dispatchEvent(new Event("resize"));
    await vi.advanceTimersByTimeAsync(100);
    window.dispatchEvent(new Event("resize"));
    await vi.advanceTimersByTimeAsync(199);
    expect(FakeWorker.all[0]!.posted).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(FakeWorker.all[0]!.posted).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(FakeWorker.all[0]!.posted).toHaveLength(2);
  });
});
