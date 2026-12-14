// Ported from the source app's files.s9fix.test.ts: a file read may be BOUNDED, so a file listed small but served large cannot pull tens of megabytes
// into the page. The bound is checked on the answer's own length before the body is read.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILE_TOO_LARGE } from "@kaigilb/gilbplatformcode-file-viewer";
import { downloadFileOutcome } from "./readFile";
import { setAuth } from "../test/authHost";

const VAULT_FILE = "https://v.example.test/base/e/f1";
let fetchMock: ReturnType<typeof vi.fn>;
const blobSpy = vi.fn(async () => new Blob(["x".repeat(10)], { type: "image/png" }));
const resp = (len: number | null): Response =>
  ({ ok: true, status: 200, headers: new Headers({ "content-type": "image/png", ...(len === null ? {} : { "content-length": String(len) }) }), blob: blobSpy, text: async () => "" }) as unknown as Response;

beforeEach(() => {
  setAuth();
  blobSpy.mockClear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

describe("downloadFileOutcome with maxBytes", () => {
  it("refuses an answer whose content-length is over the bound WITHOUT reading the body, and does not retry on the second credential", async () => {
    fetchMock.mockResolvedValue(resp(55_000_000));
    const o = await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 262_144 });
    expect(o.kind).toBe("failed");
    expect(o.kind === "failed" && o.detail).toBe(FILE_TOO_LARGE);
    expect(blobSpy).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("accepts an answer inside the bound", async () => {
    fetchMock.mockResolvedValue(resp(12_000));
    expect((await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 262_144 })).kind).toBe("ok");
  });
  it("an answer with no length is read, then refused when the bytes are over the bound", async () => {
    blobSpy.mockResolvedValueOnce(new Blob(["x".repeat(300_000)], { type: "image/png" }));
    fetchMock.mockResolvedValue(resp(null));
    const o = await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 262_144 });
    expect(o.kind === "failed" && o.detail).toBe(FILE_TOO_LARGE);
  });
  it("with no bound given nothing changes: a large answer is read", async () => {
    fetchMock.mockResolvedValue(resp(55_000_000));
    expect((await downloadFileOutcome("f1", VAULT_FILE)).kind).toBe("ok");
  });
});
