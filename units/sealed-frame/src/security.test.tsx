// The security-critical lines of the sealed frame, each pinned by value. The CSP string below was copied by script
// from the source app's frameHtml.ts (the nonce is 32 zeros).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";

vi.mock("virtual:fileview-frames", () => ({
  FRAMES: { markdown: { js: { url: "/assets/fileview-markdown-aaaaaaaaaa.js", sha256: "a".repeat(64) }, assets: {}, lazy: null } },
}));

import { BEAT_LIMIT_MS, FLOOD_LIMIT, NEED_LIMIT, READY_LIMIT_MS, SealedFrame, START_LIMIT_MS, TICK_MS, forgetLoadedFrames, frameCsp, frameHtml, loadFrame } from "./index";

const NONCE = "0".repeat(32);
const SOURCE_CSP = "default-src 'none'; script-src 'nonce-00000000000000000000000000000000' blob: 'wasm-unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; connect-src blob: data:; media-src 'none'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; webrtc 'block'";

const loaded = () => Promise.resolve({ js: new TextEncoder().encode("export default 1").buffer as ArrayBuffer, assets: {} });

beforeEach(() => {
  vi.useFakeTimers();
  forgetLoadedFrames();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the frame's policy is the source's, character for character", () => {
  it("frameCsp gives exactly the source string", () => {
    expect(frameCsp(NONCE)).toBe(SOURCE_CSP);
  });
  it("frameHtml carries that policy in a meta tag and runs only the one nonce'd script", () => {
    const html = frameHtml(NONCE);
    expect(html).toContain(`<meta http-equiv="Content-Security-Policy" content="${SOURCE_CSP}">`);
    expect(html).toContain(`<script nonce="${NONCE}">`);
    expect(html.match(/<script/g)).toHaveLength(1);
  });
});

describe("the iframe is sealed", () => {
  it("has sandbox=allow-scripts exactly, and never allow-same-origin", () => {
    const view = render(<SealedFrame viewer="markdown" bytes={new Blob(["x"])} name="n.md" load={loaded} onFail={() => undefined} />);
    const iframe = view.container.querySelector("iframe") as HTMLIFrameElement;
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("sandbox")).not.toContain("allow-same-origin");
    expect(iframe.hasAttribute("srcdoc")).toBe(true);
    expect(iframe.getAttribute("allow")).toBe("");
    expect(iframe.getAttribute("referrerpolicy")).toBe("no-referrer");
  });
});

describe("the limits are the source's", () => {
  it("START 30 s, BEAT 10 s, READY 30 s, FLOOD 200 a second, TICK 500 ms, NEED 600", () => {
    expect(START_LIMIT_MS).toBe(30_000);
    expect(BEAT_LIMIT_MS).toBe(10_000);
    expect(READY_LIMIT_MS).toBe(30_000);
    expect(FLOOD_LIMIT).toBe(200);
    expect(TICK_MS).toBe(500);
    expect(NEED_LIMIT).toBe(600);
  });
});

describe("the loader asks with no credentials and checks the hash", () => {
  it("fetches with credentials omit", async () => {
    const body = new TextEncoder().encode("hello").buffer as ArrayBuffer;
    const seen: Array<RequestInit | undefined> = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init?: RequestInit) => {
      seen.push(init);
      return new Response(body, { status: 200 });
    }));
    await loadFrame("markdown").catch(() => undefined);
    expect(seen.length).toBeGreaterThan(0);
    for (const init of seen) expect(init?.credentials).toBe("omit");
  });
});

describe("only the frame's own window is believed", () => {
  it("ignores a message whose source is another window, however well formed", async () => {
    const onShown = vi.fn();
    const view = render(<SealedFrame viewer="markdown" bytes={new Blob(["x"])} name="n.md" load={loaded} onFail={() => undefined} onShown={onShown} />);
    const iframe = view.container.querySelector("iframe") as HTMLIFrameElement;
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "shown" }, source: window }));
    });
    expect(onShown).not.toHaveBeenCalled();
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "shown" }, source: iframe.contentWindow }));
    });
    expect(onShown).toHaveBeenCalledTimes(1);
  });
  it("ignores a message with no source even when the frame's window is gone too", async () => {
    const onShown = vi.fn();
    const view = render(<SealedFrame viewer="markdown" bytes={new Blob(["x"])} name="n.md" load={loaded} onFail={() => undefined} onShown={onShown} />);
    const iframe = view.container.querySelector("iframe") as HTMLIFrameElement;
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    Object.defineProperty(iframe, "contentWindow", { value: null, configurable: true });
    expect(iframe.contentWindow).toBeNull();
    act(() => {
      window.dispatchEvent(new MessageEvent("message", { data: { type: "shown" }, source: null }));
    });
    expect(onShown).not.toHaveBeenCalled();
  });
});

describe("the one script the frame trusts is the six frame files, in order", () => {
  it("frameHtml holds them joined by a newline, lockdown first and the bootstrap last", async () => {
    const parts = await Promise.all(
      ["frameLockdown", "frameTheme", "frameTalk", "frameNeed", "frameHost", "frameBootstrap"].map(async (n) => (await import(`./frame/${n}.js?raw`)).default as string),
    );
    const html = frameHtml(NONCE);
    expect(html).toContain(`>${parts.join("\n")}</script>`);
    for (const p of parts) expect(p.length).toBeGreaterThan(100);
  });
});

describe("the frame files are pinned by hash (a change to any of them is a security change and must change this list)", () => {
  const PINNED: Record<string, string> = {
    frameLockdown: "ed50128aa53652450aa3bfda578461c1a7f0ba04113670efab7b00490e0a86d2",
    frameTheme: "e1de5278fc9cf6b28a7b0760b8e1acbd2548ba2fbeed2624f58ee0c6e9822fc0",
    frameTalk: "d22b6a262bbca6f14c265745c70a89b5f162a9e5e26e92aa994ad9952833c197",
    frameNeed: "7df46283765a79681c4e0587bb6c3131bf4954164787eab2160644f4ef19045d",
    frameHost: "7b4e62f8c3bfa8c1c3024fcd8cb946265ad61ec93f01ad59a558b29334ad60d2",
    frameBootstrap: "d510d952d919de0c13780555466287f6e083ab489999ab1a1ce653148539bcb1",
  };
  for (const [name, hash] of Object.entries(PINNED)) {
    it(`${name}.js has the pinned sha256`, async () => {
      const text = (await import(`./frame/${name}.js?raw`)).default as string;
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      expect(Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")).toBe(hash);
    });
  }
});

describe("the lockdown script", () => {
  it("adds a second policy that allows scripts from blob: only", async () => {
    const text = (await import("./frame/frameLockdown.js?raw")).default as string;
    document.head.innerHTML = "";
    const fakeWindow: Record<string, unknown> = { RTCPeerConnection: class {} };
    new Function("window", "document", text)(fakeWindow, document);
    expect(fakeWindow.RTCPeerConnection).toBeUndefined();
    expect(fakeWindow.history).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(fakeWindow, "history")?.configurable).toBe(false);
    const metas = Array.from(document.head.querySelectorAll("meta[http-equiv='Content-Security-Policy']"));
    expect(metas.map((m) => m.getAttribute("content"))).toContain("script-src blob: 'wasm-unsafe-eval'");
  });
});

describe("a frame that never says ready is given up on", () => {
  it("is removed as broken after READY_LIMIT_MS of visible time, and not before", async () => {
    const onFail = vi.fn();
    render(<SealedFrame viewer="markdown" bytes={new Blob(["x"])} name="n.md" load={loaded} onFail={onFail} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(READY_LIMIT_MS - 2000); });
    expect(onFail).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
    expect(onFail).toHaveBeenCalledWith("broken");
  });
});
