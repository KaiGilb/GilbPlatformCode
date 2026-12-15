import { describe, expect, it, vi } from "vitest";
import { FILE_TOO_LARGE, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import { fakeFileViewHost, fakeFiles, sampleUrl, STATE_FILES } from "../src/fakeHost";
import { sampleRows, stubPage } from "./helpers";

const files = fakeFiles(sampleRows());
const named = (n: string): ViewFile => files.find((f) => f.name === n)!;

describe("the fake host", () => {
  it("lists the samples with the sizes the script wrote, then the state files", () => {
    expect(files.slice(0, 8).map((f) => [f.name, f.byteSize])).toEqual(sampleRows().map((r) => [r.name, r.byteSize]));
    expect(files.slice(8)).toEqual(STATE_FILES);
  });
  it("serves a sample from the app's own assets, typed as the list says", async () => {
    const { asked } = stubPage();
    const out = await fakeFileViewHost().readFile(named("photo.png"), { maxBytes: 1_000_000 });
    expect(out.kind).toBe("ok");
    if (out.kind === "ok") expect(out.blob.type).toBe("image/png");
    expect(asked).toEqual([sampleUrl(named("photo.png"))]);
  });
  it("refuses a sample over maxBytes after reading it", async () => {
    stubPage();
    const out = await fakeFileViewHost().readFile(named("photo.png"), { maxBytes: 100 });
    expect(out.kind === "failed" && out.detail).toBe(FILE_TOO_LARGE);
  });
  it("answers the states by name: too large, gone, forbidden", async () => {
    stubPage();
    const h = fakeFileViewHost();
    const big = await h.readFile(named("too-big-when-read.txt"), { maxBytes: 5 });
    expect(big.kind === "failed" && big.detail).toBe(FILE_TOO_LARGE);
    expect((await h.readFile(named("gone.txt"), { maxBytes: 5 })).kind).toBe("gone");
    expect((await h.readFile(named("locked.txt"), { maxBytes: 5 })).kind).toBe("forbidden");
  });
  it("a missing sample is a failed read with the status", async () => {
    stubPage();
    const out = await fakeFileViewHost().readFile({ ...named("hello.txt"), name: "nothing.txt" }, { maxBytes: 5 });
    expect(out).toMatchObject({ kind: "failed", status: 404 });
  });
  it("a network error is a failed read with no status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const out = await fakeFileViewHost().readFile(named("hello.txt"), { maxBytes: 5 });
    expect(out).toMatchObject({ kind: "failed", status: null });
  });
  it("saves by clicking a link with the file's name, and saves nothing for a state", async () => {
    stubPage();
    const names: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { names.push(this.download); });
    expect((await fakeFileViewHost().saveFile(named("hello.txt"))).kind).toBe("ok");
    expect((await fakeFileViewHost().saveFile(named("gone.txt"))).kind).toBe("gone");
    expect(names).toEqual(["hello.txt"]);
  });
  it("words an outcome with the platform host's sentences", () => {
    expect(fakeFileViewHost().fetchMessage({ kind: "gone", url: "u" }, "a.txt")).toBe('"a.txt" is no longer in your vault.');
  });
});
