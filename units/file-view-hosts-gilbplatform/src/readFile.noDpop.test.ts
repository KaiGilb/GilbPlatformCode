// Ported from the source app's files.qa2.test.ts: the empty-body and too-large answers are kept when only the Bearer leg could ask.
// The source's header says: the door tries DPoP, then Bearer, and returns the "more informative" of the two; when the DPoP leg could not even
// start, the Bearer leg's empty-body answer must not be dropped and the person told to check the connection.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILE_EMPTY_BODY, FILE_TOO_LARGE } from "@kaigilb/gilbplatformcode-file-viewer";
import { downloadFileOutcome } from "./readFile";
import { setAuth } from "../test/authHost";

const VAULT_FILE = "https://v.example.test/base/e/f1";
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  setAuth({ dpop: "throw" });
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

describe("the empty-body answer is kept when only the Bearer leg could ask", () => {
  it("answers FILE_EMPTY_BODY for a 200 with no bytes when the DPoP leg could not start", async () => {
    fetchMock.mockImplementation(async () => new Response(new Uint8Array(0), { status: 200, headers: { "content-type": "application/pdf" } }));
    const o = await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 50 * 1024 * 1024 });
    expect(o.kind === "failed" && o.detail).toBe(FILE_EMPTY_BODY);
  });

  it("answers FILE_TOO_LARGE for a body over the bound when the DPoP leg could not start (no Content-Length)", async () => {
    fetchMock.mockImplementation(async () => new Response(new Uint8Array(10_000), { status: 200, headers: { "content-type": "application/octet-stream" } }));
    const o = await downloadFileOutcome("f1", VAULT_FILE, { maxBytes: 5_000 });
    expect(o.kind === "failed" && o.detail).toBe(FILE_TOO_LARGE);
  });
});
