import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("virtual:fileview-frames", () => ({
  FRAMES: {
    pdf: {
      js: { url: "/app/assets/fileview-pdf-aaaaaaaaaa.js", sha256: null },
      assets: { worker: { url: "/app/assets/fileview-pdf-worker-bbbbbbbbbb.js", sha256: null } },
      lazy: { url: "/app/assets/fileview-pdf-lazy-cccccccccc.json", sha256: null },
    },
    markdown: { js: { url: "/app/assets/fileview-markdown-dddddddddd.js", sha256: null }, assets: {}, lazy: null },
  },
}));

import { forgetLoadedFrames, loadFrame, loadLazyAsset } from "./frameLoader";

const bytes = (...n: number[]) => new Uint8Array(n).buffer;
let calls: string[] = [];
beforeEach(() => {
  forgetLoadedFrames();
  calls = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    calls.push(url);
    if (url.endsWith(".json")) return new Response(JSON.stringify({ "a.bcmap": { url: "/app/assets/a.bcmap", sha256: null }, "b.pfb": { url: "/app/assets/b.pfb", sha256: null } }), { status: 200 });
    if (url.endsWith("a.bcmap")) return new Response(bytes(1, 2, 3), { status: 200 });
    if (url.endsWith("b.pfb")) return new Response("nope", { status: 404 });
    return new Response(bytes(9), { status: 200 });
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe("loadFrame / loadLazyAsset", () => {
  it("fetches nothing until a viewer is asked for, and only that viewer's own files", async () => {
    expect(calls).toEqual([]);
    await loadFrame("markdown");
    expect(calls).toEqual(["/app/assets/fileview-markdown-dddddddddd.js"]);
  });

  it("brings the PDF code and its worker with start, but no cmap or font", async () => {
    const f = await loadFrame("pdf");
    expect(Object.keys(f.assets)).toEqual(["worker"]);
    expect(calls).toEqual(["/app/assets/fileview-pdf-aaaaaaaaaa.js", "/app/assets/fileview-pdf-worker-bbbbbbbbbb.js"]);
  });

  it("fetches a cmap or font only when named, once, and hands out a copy each time", async () => {
    const one = await loadLazyAsset("pdf", "a.bcmap");
    const two = await loadLazyAsset("pdf", "a.bcmap");
    expect(new Uint8Array(one!)).toEqual(new Uint8Array([1, 2, 3]));
    expect(two).not.toBe(one);
    expect(calls.filter((c) => c.endsWith("a.bcmap")).length).toBe(1);
    expect(calls.filter((c) => c.endsWith(".json")).length).toBe(1);
  });

  it("gives null for a name that is not in the viewer's list, and fetches nothing for it", async () => {
    await loadLazyAsset("pdf", "a.bcmap");
    calls.length = 0;
    for (const name of ["zzz.bcmap", "__proto__", "constructor", "../a.bcmap", "toString"]) expect(await loadLazyAsset("pdf", name)).toBeNull();
    expect(calls).toEqual([]);
  });

  it("gives null for a viewer that has no list, and for a file that cannot be fetched", async () => {
    expect(await loadLazyAsset("markdown", "a.bcmap")).toBeNull();
    expect(await loadLazyAsset("nope", "a.bcmap")).toBeNull();
    expect(await loadLazyAsset("pdf", "b.pfb")).toBeNull();
  });
});
