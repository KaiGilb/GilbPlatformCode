// A viewer's files are fetched together, at most six at once.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("virtual:fileview-frames", () => ({
  FRAMES: {
    word: {
      js: { url: "/app/assets/word.js", sha256: null },
      assets: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`a${i}`, { url: `/app/assets/a${i}.bin`, sha256: null }])),
      lazy: null,
    },
  },
}));

import { FETCH_PARALLEL, forgetLoadedFrames, loadFrame } from "./frameLoader";

let inFlight = 0;
let peak = 0;
let failing: string | null = null;
let calls: string[] = [];

beforeEach(() => {
  forgetLoadedFrames();
  inFlight = 0;
  peak = 0;
  failing = null;
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url);
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 10));
    inFlight--;
    if (url === failing) return new Response("no", { status: 404 });
    // Each file's one byte is the number in its name, so the order the loader hands them back in can be checked.
    const n = Number((url.match(/a(\d+)\.bin/) ?? [])[1] ?? 99);
    return new Response(new Uint8Array([n]).buffer, { status: 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("loadFrame fetches in parallel", () => {
  it("has the limit at six", () => {
    expect(FETCH_PARALLEL).toBe(6);
  });

  it("runs more than one fetch at once, and never more than six", async () => {
    await loadFrame("word");
    expect(calls.length).toBe(13);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
  });

  it("hands each file back under its own name", async () => {
    const f = await loadFrame("word");
    expect(new Uint8Array(f.js)[0]).toBe(99);
    for (let i = 0; i < 12; i++) expect(new Uint8Array(f.assets[`a${i}`]!)[0]).toBe(i);
  });

  it("fails as before when one of the files cannot be had, and keeps nothing of the failure", async () => {
    failing = "/app/assets/a7.bin";
    await expect(loadFrame("word")).rejects.toThrow(/viewer file answered 404/);
    failing = null;
    await expect(loadFrame("word")).resolves.toBeTruthy();
  });
});
