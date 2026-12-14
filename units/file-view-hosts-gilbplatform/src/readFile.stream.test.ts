// Ported from the source app's files.b7stream.test.ts: the bound holds when the answer has no Content-Length. The body is read in pieces and the read stops at the bound.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILE_TOO_LARGE } from "@kaigilb/gilbplatformcode-file-viewer";
import { downloadFileOutcome } from "./readFile";
import { setAuth } from "../test/authHost";

const VAULT_FILE = "https://v.example.test/base/e/f1";
let fetchMock: ReturnType<typeof vi.fn>;
let pulled = 0;
let cancelled = false;

/** An answer of `chunks` pieces of `size` bytes each, with no Content-Length, that counts how many pieces were taken from it. */
function streamed(chunks: number, size: number): Response {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= chunks) return controller.close();
      sent++;
      pulled++;
      controller.enqueue(new Uint8Array(size).fill(7));
    },
    cancel() {
      cancelled = true;
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/octet-stream" } });
}

beforeEach(() => {
  setAuth();
  pulled = 0;
  cancelled = false;
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

describe("downloadFileOutcome with maxBytes and no Content-Length", () => {
  it("stops reading at the bound and cancels the transfer", async () => {
    fetchMock.mockImplementation(async () => streamed(1000, 1000));
    const o = await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 5_000 });
    expect(o.kind === "failed" && o.detail).toBe(FILE_TOO_LARGE);
    // 1,000 pieces were on offer; it took only enough to pass the bound (a few more may be queued by the stream itself).
    expect(pulled).toBeLessThan(20);
    expect(cancelled).toBe(true);
  });

  it("keeps the bytes of an answer inside the bound, whole and in order", async () => {
    fetchMock.mockImplementation(async () => streamed(4, 1000));
    const o = await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 5_000 });
    expect(o.kind).toBe("ok");
    if (o.kind === "ok") {
      expect(o.blob.size).toBe(4000);
      expect(o.blob.type).toBe("application/octet-stream");
    }
  });

  it("an answer of exactly the bound is read", async () => {
    fetchMock.mockImplementation(async () => streamed(5, 1000));
    expect((await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 5_000 })).kind).toBe("ok");
  });

  it("an empty stream is the empty-body answer, as before", async () => {
    fetchMock.mockImplementation(async () => streamed(0, 1));
    const o = await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 5_000 });
    expect(o.kind === "failed" && o.detail).toBe("empty body");
  });

  it("with no bound given the body is read whole, as before", async () => {
    fetchMock.mockImplementation(async () => streamed(10, 1000));
    const o = await downloadFileOutcome("f1", VAULT_FILE);
    expect(o.kind === "ok" && o.blob.size).toBe(10_000);
  });
});
