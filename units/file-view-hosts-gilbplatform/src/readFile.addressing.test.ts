// Ported from the source app's downloadFileOutcome.c161.test.ts: only a 404 at the file's own vault may be called `gone`.
//
// The rule these arms enforce: an absence claim is licensed by WHERE WE ACTUALLY WENT, never by whether an argument was supplied.
// A 404 from a fallback door is a statement about our reach, not about the vault's contents.
//
// Same inputs and expectations as the source; the platform's origin is example.test, and the credential seam is the unit's
// `setLwsAuth` (test/authHost.ts) where the source mocked its dpop and token modules.
import { describe, expect, it, vi, beforeEach } from "vitest";
import { downloadFileOutcome } from "./readFile";
import { fileFetchMessage } from "./fetchMessage";
import { setAuth } from "../test/authHost";

const FILE_ID = "jbetv9hk8wnb";
const PROD = "https://example.test";

let fetchMock: ReturnType<typeof vi.fn>;
let asked: string[];

/** Answer every request with one status, recording the URL actually asked. */
function answerWith(status: number, opts: { empty?: boolean } = {}) {
  fetchMock.mockImplementation(async (url: string) => {
    asked.push(String(url));
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ "content-type": "image/png" }),
      blob: async () => (opts.empty ? new Blob([]) : new Blob([new Uint8Array(64)], { type: "image/png" })),
      text: async () => "{}",
    } as unknown as Response;
  });
}

beforeEach(() => {
  setAuth();
  asked = [];
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

describe("only a 404 at the file's OWN vault may be called `gone`", () => {
  it("ACCEPTANCE: a 404 at the vault's own door IS `gone`", async () => {
    answerWith(404);
    const out = await downloadFileOutcome(FILE_ID, `https://veda.example.test/base/e/${FILE_ID}`);
    expect(out.kind).toBe("gone");
    expect(asked[0]).toBe(`https://veda.example.test/files/${FILE_ID}`);
  });

  it("ACCEPTANCE: a 404 with NO address is `unaddressed`, never `gone`", async () => {
    answerWith(404);
    const out = await downloadFileOutcome(FILE_ID, null);
    expect(out.kind).toBe("unaddressed");
    expect(asked[0]).toBe(`${PROD}/files/${FILE_ID}`);
  });

  // Each of these is non-null yet resolves to the platform origin, so each one used to be reported as the file having left the vault.
  const uselessAddresses: [string, string][] = [
    ["an empty string", ""],
    ["the unresolved-vault sentinel", "urn:base:unresolved-vault"],
    ["a bare opaque id", "jbetv9hk8wnb"],
    ["a relative path", "/base/e/jbetv9hk8wnb"],
    ["an entity URI already on the platform origin", `${PROD}/base/e/${FILE_ID}`],
  ];
  for (const [label, at] of uselessAddresses) {
    it(`ACCEPTANCE: ${label} lands on the platform origin, so a 404 is 'unaddressed', NOT 'gone'`, async () => {
      answerWith(404);
      const out = await downloadFileOutcome(FILE_ID, at);
      // It reached the fallback door...
      expect(asked[0]).toBe(`${PROD}/files/${FILE_ID}`);
      // ...so it may NOT claim the vault no longer holds the file.
      expect(out.kind).toBe("unaddressed");
      expect(out.kind).not.toBe("gone");
    });
  }
});

describe("a denial outranks an absence; the two legs cannot downgrade each other", () => {
  it("ACCEPTANCE: a 403 on either credential leg is `forbidden`, never `gone`", async () => {
    answerWith(403);
    const out = await downloadFileOutcome(FILE_ID, `https://veda.example.test/base/e/${FILE_ID}`);
    expect(out.kind).toBe("forbidden");
  });

  it("ACCEPTANCE: DPoP 403 then Bearer 404 reports FORBIDDEN, not the last leg's absence", async () => {
    let n = 0;
    fetchMock.mockImplementation(async (url: string) => {
      asked.push(String(url));
      const status = n++ === 0 ? 403 : 404; // leg 1 denies, leg 2 "absent"
      return {
        ok: false,
        status,
        headers: new Headers(),
        blob: async () => new Blob([]),
        text: async () => "{}",
      } as unknown as Response;
    });
    const out = await downloadFileOutcome(FILE_ID, `https://veda.example.test/base/e/${FILE_ID}`);
    // Taking the LAST leg would tell the owner their file is gone when it is merely forbidden.
    expect(out.kind).toBe("forbidden");
  });

  it("ACCEPTANCE: a 200 with an empty body is `failed`, never an absence", async () => {
    answerWith(200, { empty: true });
    const out = await downloadFileOutcome(FILE_ID, `https://veda.example.test/base/e/${FILE_ID}`);
    expect(out.kind).toBe("failed");
  });
});

describe("fileFetchMessage: exactly one member may claim absence", () => {
  it("ACCEPTANCE: only `gone` produces the 'no longer in your vault' sentence", () => {
    const url = "https://veda.example.test/files/x";
    expect(fileFetchMessage({ kind: "gone", url }, "f.png")).toMatch(/no longer in your vault/i);
    for (const other of [
      { kind: "unaddressed", url } as const,
      { kind: "forbidden", status: 403, url } as const,
      { kind: "failed", status: 500, url, detail: null } as const,
    ]) {
      expect(fileFetchMessage(other, "f.png")).not.toMatch(/no longer in your vault/i);
    }
  });
});
