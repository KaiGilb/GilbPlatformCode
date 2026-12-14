import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { createRef } from "react";

vi.mock("virtual:fileview-frames", () => ({
  FRAMES: { markdown: { js: { url: "/app/assets/fileview-markdown-aaaaaaaaaa.js", sha256: "a".repeat(64) }, assets: {}, lazy: null } },
}));

import SealedFrame, {
  BEAT_LIMIT_MS,
  FLOOD_LIMIT,
  NEED_LIMIT,
  START_LIMIT_MS,
  type SealedFrameHandle,
} from "./SealedFrame";
import { forgetLoadedFrames } from "./frameLoader";

const loaded = () => Promise.resolve({ js: new TextEncoder().encode("export default 1").buffer as ArrayBuffer, assets: {} });
const bytes = () => new Blob(["# hello"]);

function setup(over: Partial<React.ComponentProps<typeof SealedFrame>> = {}) {
  const onFail = vi.fn();
  const onShown = vi.fn();
  const onLink = vi.fn();
  const onEsc = vi.fn();
  const onState = vi.fn();
  const ref = createRef<SealedFrameHandle>();
  const ui = (extra: Partial<React.ComponentProps<typeof SealedFrame>> = {}) => (
    <SealedFrame ref={ref} viewer="markdown" bytes={bytes()} name="n.md" load={loaded} onFail={onFail} onShown={onShown} onLink={onLink} onEsc={onEsc} onState={onState} {...over} {...extra} />
  );
  const view = render(ui());
  const iframe = view.container.querySelector("iframe") as HTMLIFrameElement;
  const post = vi.spyOn(iframe.contentWindow!, "postMessage");
  const fromFrame = (data: unknown) =>
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data, source: iframe.contentWindow }));
    });
  return { view, iframe, post, fromFrame, onFail, onShown, onLink, onEsc, onState, ref, ui };
}

const flush = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const setVisibility = (v: "visible" | "hidden") => Object.defineProperty(document, "visibilityState", { value: v, configurable: true });

beforeEach(() => {
  vi.useFakeTimers();
  forgetLoadedFrames();
  setVisibility("visible");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setVisibility("visible");
});

describe("SealedFrame", () => {
  it("is sealed: script only, no origin, no referrer, no permissions", () => {
    const { iframe } = setup();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
    expect(iframe.getAttribute("allow")).toBe("");
    expect(iframe.getAttribute("title")).toBe("n.md");
    expect(iframe.getAttribute("srcdoc")).toContain("Content-Security-Policy");
  });

  it("starts the viewer once, after ready, with the buffers transferred", async () => {
    const { fromFrame, post } = setup();
    fromFrame({ type: "ready" });
    await flush();
    fromFrame({ type: "ready" });
    await flush();
    expect(post).toHaveBeenCalledTimes(1);
    const [msg, target, transfer] = post.mock.calls[0]! as unknown as [Record<string, unknown>, string, ArrayBuffer[]];
    expect(target).toBe("*");
    expect(msg.type).toBe("start");
    expect(msg.name).toBe("n.md");
    expect(transfer.length).toBe(2);
    expect(Object.keys((msg as { theme: object }).theme)).toContain("scheme");
  });

  it("ignores a message that does not come from its own frame", async () => {
    const { post, onShown, onLink, onFail } = setup();
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "ready" }, source: window }));
      window.dispatchEvent(new MessageEvent("message", { data: { type: "shown" }, source: null }));
      window.dispatchEvent(new MessageEvent("message", { data: { type: "link", url: "https://a.example" } }));
    });
    await flush();
    expect(post).not.toHaveBeenCalled();
    expect(onShown).not.toHaveBeenCalled();
    expect(onLink).not.toHaveBeenCalled();
    expect(onFail).not.toHaveBeenCalled();
  });

  it("passes on what the guard accepts and drops the rest", async () => {
    const { fromFrame, onShown, onLink, onEsc, onState, onFail } = setup();
    fromFrame({ type: "ready" });
    await flush();
    fromFrame({ type: "shown" });
    fromFrame({ type: "state", state: { page: 3 } });
    fromFrame({ type: "link", url: "https://a.example/" });
    fromFrame({ type: "esc" });
    fromFrame({ type: "state", state: { page: { evil: 1 } } });
    fromFrame({ type: "nonsense" });
    expect(onShown).toHaveBeenCalledTimes(1);
    expect(onState).toHaveBeenCalledTimes(1);
    expect(onLink).toHaveBeenCalledWith("https://a.example/");
    expect(onEsc).toHaveBeenCalledTimes(1);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("an error from the frame removes it and reports the code", async () => {
    const { fromFrame, onFail, view } = setup();
    fromFrame({ type: "ready" });
    await flush();
    fromFrame({ type: "error", code: "locked" });
    expect(onFail).toHaveBeenCalledWith("locked");
    expect(view.container.querySelector("iframe")).toBeNull();
  });

  it("removes the frame when it is not shown within 30 seconds of start", async () => {
    const { fromFrame, onFail, view } = setup();
    fromFrame({ type: "ready" });
    await flush();
    for (let t = 0; t < START_LIMIT_MS; t += 1000) {
      await advance(1000);
      fromFrame({ type: "beat" });
    }
    expect(onFail).not.toHaveBeenCalled();
    for (let t = 0; t < 2000; t += 1000) {
      await advance(1000);
      fromFrame({ type: "beat" });
    }
    expect(onFail).toHaveBeenCalledWith("slow");
    expect(view.container.querySelector("iframe")).toBeNull();
  });

  it("a frame that shows in time is left alone for a long time while it beats", async () => {
    const { fromFrame, onFail } = setup();
    fromFrame({ type: "ready" });
    await flush();
    fromFrame({ type: "shown" });
    for (let t = 0; t < 120_000; t += 1000) {
      await advance(1000);
      fromFrame({ type: "beat" });
    }
    expect(onFail).not.toHaveBeenCalled();
  });

  it("removes the frame when the beat stops for 10 visible seconds", async () => {
    const { fromFrame, onFail } = setup();
    fromFrame({ type: "ready" });
    await flush();
    fromFrame({ type: "shown" });
    await advance(BEAT_LIMIT_MS - 1000);
    expect(onFail).not.toHaveBeenCalled();
    await advance(2000);
    expect(onFail).toHaveBeenCalledWith("slow");
  });

  it("counts only visible time for the beat and the start limit", async () => {
    const { fromFrame, onFail } = setup();
    fromFrame({ type: "ready" });
    await flush();
    setVisibility("hidden");
    await advance(10 * 60_000);
    expect(onFail).not.toHaveBeenCalled();
    setVisibility("visible");
    await advance(BEAT_LIMIT_MS - 1000);
    expect(onFail).not.toHaveBeenCalled();
    await advance(2000);
    expect(onFail).toHaveBeenCalledWith("slow");
  });

  it("removes a frame that loads a second time (it navigated)", async () => {
    const { iframe, onFail, view } = setup();
    act(() => void iframe.dispatchEvent(new Event("load")));
    expect(onFail).not.toHaveBeenCalled();
    act(() => void iframe.dispatchEvent(new Event("load")));
    expect(onFail).toHaveBeenCalledWith("broken");
    expect(view.container.querySelector("iframe")).toBeNull();
  });

  it("removes a frame that sends more than 200 messages in a second", async () => {
    const { fromFrame, onFail } = setup();
    fromFrame({ type: "ready" });
    await flush();
    for (let i = 0; i < FLOOD_LIMIT - 1; i++) fromFrame({ type: "beat" });
    expect(onFail).not.toHaveBeenCalled();
    fromFrame({ type: "beat" });
    expect(onFail).toHaveBeenCalledWith("broken");
  });

  it("answers a need from the viewer's own files with the bytes, transferred, and a name it has not got with missing", async () => {
    const loadAsset = vi.fn(async (_v: string, name: string) => (name === "a.bcmap" ? new Uint8Array([1, 2, 3]).buffer : null));
    const { fromFrame, post } = setup({ loadAsset });
    fromFrame({ type: "ready" });
    await flush();
    post.mockClear();
    fromFrame({ type: "need", name: "a.bcmap" });
    await flush();
    fromFrame({ type: "need", name: "zzz.bcmap" });
    await flush();
    expect(loadAsset).toHaveBeenCalledWith("markdown", "a.bcmap");
    const [first, , t1] = post.mock.calls[0]! as unknown as [{ type: string; name: string; bytes: ArrayBuffer }, string, ArrayBuffer[]];
    expect(first.type).toBe("asset");
    expect(first.name).toBe("a.bcmap");
    expect(new Uint8Array(first.bytes)).toEqual(new Uint8Array([1, 2, 3]));
    expect(t1.length).toBe(1);
    expect(post.mock.calls[1]![0]).toEqual({ type: "asset", name: "zzz.bcmap", missing: true });
  });

  it("ignores a need with a bad name, and a need before start", async () => {
    const loadAsset = vi.fn(async () => new ArrayBuffer(1));
    const { fromFrame } = setup({ loadAsset });
    fromFrame({ type: "need", name: "early.bcmap" });
    fromFrame({ type: "ready" });
    await flush();
    fromFrame({ type: "need", name: "../etc/passwd" });
    fromFrame({ type: "need", name: 5 });
    await flush();
    expect(loadAsset).not.toHaveBeenCalled();
  });

  it("answers no more than NEED_LIMIT needs from one frame", async () => {
    const loadAsset = vi.fn(async () => new ArrayBuffer(1));
    const { fromFrame, onFail } = setup({ loadAsset });
    fromFrame({ type: "ready" });
    await flush();
    for (let i = 0; i < NEED_LIMIT + 5; i++) {
      if (i % 100 === 99) await advance(1100);
      fromFrame({ type: "need", name: `f${i}.bcmap` });
    }
    await flush();
    expect(loadAsset).toHaveBeenCalledTimes(NEED_LIMIT);
    expect(onFail).not.toHaveBeenCalled();
  });

  it("tells the app when the person pressed the find key in the frame", async () => {
    const onWantFind = vi.fn();
    const { fromFrame } = setup({ onWantFind });
    fromFrame({ type: "ready" });
    await flush();
    fromFrame({ type: "wantFind" });
    expect(onWantFind).toHaveBeenCalledTimes(1);
  });

  it("is not re-mounted by a re-render with new callbacks or a new Blob for the same file", async () => {
    const { view, iframe, ui, fromFrame } = setup();
    fromFrame({ type: "ready" });
    await flush();
    view.rerender(ui({ onShown: vi.fn(), onLink: vi.fn() }));
    expect(view.container.querySelector("iframe")).toBe(iframe);
  });

  it("sends a command to the frame", async () => {
    const { ref, post, fromFrame } = setup();
    fromFrame({ type: "ready" });
    await flush();
    post.mockClear();
    ref.current!.cmd("zoom", 2);
    expect(post).toHaveBeenCalledWith({ type: "cmd", name: "zoom", value: 2 }, "*", []);
  });

  it("says the app was updated when the served file is not the one this build names", async () => {
    // The server answers an old file name with index.html and status 200.
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<!doctype html><title>App</title>", { status: 200 })));
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: real.getRandomValues.bind(real), subtle: { digest: async () => new Uint8Array(32).buffer } });
    const onFail = vi.fn();
    const view = render(<SealedFrame viewer="markdown" bytes={bytes()} name="n.md" onFail={onFail} />);
    const iframe = view.container.querySelector("iframe") as HTMLIFrameElement;
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "ready" }, source: iframe.contentWindow }));
    });
    await flush();
    expect(onFail).toHaveBeenCalledWith("updated");
    expect(vi.mocked(fetch).mock.calls[0]![1]).toEqual({ credentials: "omit" });
    vi.unstubAllGlobals();
  });
});
