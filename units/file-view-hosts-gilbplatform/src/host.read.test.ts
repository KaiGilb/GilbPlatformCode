// The host with the real copies underneath and a fetch that answers: what a person gets for a file, from the host's own members.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILE_TOO_LARGE, MAX_VIEW_BYTES, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import { gilbPlatformFileViewHost } from "./host";
import { setAuth } from "../test/authHost";

const file: ViewFile = { id: "f1", entityUri: "https://v.example.test/base/e/f1", name: "a.txt", mediaType: "text/plain", byteSize: 5, updatedAt: 1, ended: false };
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  setAuth();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

describe("readFile through the host", () => {
  it("asks the vault that holds the file, signed, and returns its bytes", async () => {
    fetchMock.mockResolvedValue(new Response("hello", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } }));
    const out = await gilbPlatformFileViewHost().readFile(file, { maxBytes: MAX_VIEW_BYTES });
    expect(out.kind).toBe("ok");
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://v.example.test/files/f1");
    expect(init).toMatchObject({ method: "GET", credentials: "omit" });
    expect(init.headers).toMatchObject({ authorization: "DPoP t", dpop: "p", accept: "*/*" });
    if (out.kind === "ok") expect(out.blob.type).toBe("text/plain");
  });

  it("a 404 with an entity URI is `gone`; without one it is `unaddressed`", async () => {
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    expect((await gilbPlatformFileViewHost().readFile(file, { maxBytes: 10 })).kind).toBe("gone");
    const none = await gilbPlatformFileViewHost().readFile({ ...file, entityUri: undefined as unknown as string }, { maxBytes: 10 });
    expect(none.kind).toBe("unaddressed");
    expect(none.url).toBe("https://example.test/files/f1");
  });

  it("maxBytes refuses a file on its content-length before the body is read", async () => {
    const blob = vi.fn(async () => new Blob(["x"]));
    fetchMock.mockResolvedValue({ ok: true, status: 200, headers: new Headers({ "content-length": "1000" }), blob, text: async () => "" } as unknown as Response);
    const out = await gilbPlatformFileViewHost().readFile(file, { maxBytes: 999 });
    expect(out.kind === "failed" && out.detail).toBe(FILE_TOO_LARGE);
    expect(blob).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("maxBytes is the one the viewer gave: the same answer is read under a larger bound", async () => {
    fetchMock.mockImplementation(async () => new Response(new Uint8Array(100), { status: 200, headers: { "content-length": "100" } }));
    expect((await gilbPlatformFileViewHost().readFile(file, { maxBytes: 99 })).kind).toBe("failed");
    expect((await gilbPlatformFileViewHost().readFile(file, { maxBytes: 100 })).kind).toBe("ok");
  });
});

describe("fetchMessage through the host", () => {
  it("is the source's words: only `gone` says the file left the vault", () => {
    const h = gilbPlatformFileViewHost();
    expect(h.fetchMessage({ kind: "gone", url: "u" }, "a.txt")).toBe('"a.txt" is no longer in your vault.');
    expect(h.fetchMessage({ kind: "unaddressed", url: "u" }, "a.txt")).not.toMatch(/no longer/);
  });
});
