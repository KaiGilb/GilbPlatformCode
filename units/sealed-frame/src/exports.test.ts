import { describe, expect, it, vi } from "vitest";

vi.mock("virtual:fileview-frames", () => ({ FRAMES: {} }));

import * as unit from "./index";

const EXPECTED = [
  "ASSET_NAME", "BEAT_LIMIT_MS", "FETCH_PARALLEL", "FLOOD_LIMIT", "FrameStaleError", "MAX_LINK_CHARS", "MAX_STATE_KEYS",
  "MAX_STATE_KEY_CHARS", "MAX_STATE_STRING", "NEED_LIMIT", "READY_LIMIT_MS", "START_LIMIT_MS", "SealedFrame", "TICK_MS",
  "copyLoaded", "default", "forgetLoadedFrames", "frameCsp", "frameHtml", "loadFrame", "loadLazyAsset", "newNonce", "num",
  "readFrameMessage", "readTheme", "safeLink",
];

describe("the unit's exports", () => {
  it("are exactly this list", () => {
    expect(Object.keys(unit).sort()).toEqual([...EXPECTED].sort());
  });
  it("the default export is the SealedFrame component", () => {
    expect(unit.default).toBe(unit.SealedFrame);
  });
  it("num keeps a number and gives null for everything else", () => {
    expect(unit.num(3)).toBe(3);
    expect(unit.num(0)).toBe(0);
    expect(unit.num("3")).toBeNull();
    expect(unit.num(undefined)).toBeNull();
    expect(unit.num(NaN)).toBeNaN();
  });
  it("newNonce is 32 hex digits and differs each time", () => {
    const a = unit.newNonce();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(unit.newNonce()).not.toBe(a);
  });
  it("frameHtml refuses a nonce of the wrong shape", () => {
    expect(() => unit.frameHtml("short")).toThrow(/32 hex/);
  });
  it("FrameStaleError says the app was updated", () => {
    const e = new unit.FrameStaleError();
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe("The app has been updated. Reload the page.");
  });
  it("copyLoaded gives separate bytes", () => {
    const l = { js: new Uint8Array([1, 2, 3]).buffer, assets: { a: new Uint8Array([4]).buffer } };
    const c = unit.copyLoaded(l);
    expect(c.js).not.toBe(l.js);
    expect(new Uint8Array(c.js)).toEqual(new Uint8Array([1, 2, 3]));
    expect(c.assets.a).not.toBe(l.assets.a);
  });
  it("loadFrame names a viewer that does not exist", async () => {
    await expect(unit.loadFrame("nope")).rejects.toThrow("no viewer named nope");
    await expect(unit.loadLazyAsset("nope", "x")).resolves.toBeNull();
    unit.forgetLoadedFrames();
  });
  it("readTheme gives a scheme, and the variables the page defines (and only those)", () => {
    document.documentElement.style.setProperty("--paper", "#fff");
    document.documentElement.setAttribute("data-theme", "dark");
    const t = unit.readTheme();
    expect(t["--paper"]).toBe("#fff");
    expect(t["--ink"]).toBeUndefined();
    expect(t.scheme).toBe("dark");
    document.documentElement.removeAttribute("data-theme");
    expect(unit.readTheme().scheme).toBe("light");
  });
  it("safeLink and readFrameMessage are the protocol's", () => {
    expect(unit.safeLink("https://example.test/a")).toBe("https://example.test/a");
    expect(unit.safeLink("javascript:alert(1)")).toBeNull();
    expect(unit.readFrameMessage({ type: "ready" })).toEqual({ type: "ready" });
    expect(unit.readFrameMessage({ type: "nope" })).toBeNull();
    expect(unit.ASSET_NAME.test("a.b")).toBe(true);
    expect(unit.MAX_LINK_CHARS).toBe(2000);
  });
});
