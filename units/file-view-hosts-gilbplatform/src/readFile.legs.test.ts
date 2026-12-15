// Ported from the source app's files.legs.test.ts: the table of the two credential legs of downloadFileOutcome, and the words of fileFetchMessage.
// The table's cells are the source's. The source mocked its dpop and bearer modules and its vault host `v.<its apex>` was foreign to its dev origin, so
// the vault answered at the fallback door and a 404 was `unaddressed`; here the seam is mocked the same way (the credential rule is not asked) and the
// vault host is foreign to the platform origin (`v.other.test`), so every cell holds as the source has it. The source's `print` test, which wrote the table to a file only when an environment variable named one, is left out.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FILE_EMPTY_BODY } from "@kaigilb/gilbplatformcode-file-viewer";
import { downloadFileOutcome } from "./readFile";
import { fileFetchMessage } from "./fetchMessage";

const legs = vi.hoisted(() => ({ dpop: "ok" as "ok" | "throw", bearer: "ok" as "ok" | "throw" }));
vi.mock("@kaigilb/gilbplatformcode-lws-session-bridge", async (orig) => ({
  ...(await orig<typeof import("@kaigilb/gilbplatformcode-lws-session-bridge")>()),
  dpopReadAuth: vi.fn(async () => { if (legs.dpop === "throw") throw new Error("dpop mint failed"); return { authorization: "DPoP t", dpop: "p" }; }),
  bearerHeaderFor: vi.fn(async () => { if (legs.bearer === "throw") throw new Error("bearer mint failed"); return { authorization: "Bearer t" }; }),
}));

type Leg = "ok" | "net" | "auth403" | "empty" | "large" | "notstarted" | "gone" | "http500";
const VAULT = "https://v.other.test/base/e/f1";
const MAX = 5_000;
function answer(l: Leg): Response | Error {
  switch (l) {
    case "ok": return new Response(new Uint8Array(100), { status: 200, headers: { "content-type": "application/pdf" } });
    case "net": return new Error("Failed to fetch");
    case "auth403": return new Response("no", { status: 403 });
    case "empty": return new Response(new Uint8Array(0), { status: 200 });
    case "large": return new Response(new Uint8Array(10_000), { status: 200 });
    case "gone": return new Response("x", { status: 404 });
    case "http500": return new Response("boom", { status: 500 });
    default: return new Error("n/a");
  }
}
const D: Leg[] = ["ok", "net", "auth403", "empty", "large", "notstarted", "gone", "http500"];
const B: Leg[] = ["ok", "net", "auth403", "empty", "large", "notstarted", "gone", "http500"];
// Cells the person must read right, hand-written from the spec, not from the code.
const EXPECT: Record<string, string> = {
  "notstarted|empty": "failed(empty body)", "notstarted|large": "failed(too large)", "net|empty": "failed(empty body)", "net|large": "failed(too large)",
  "http500|empty": "failed(empty body)", "http500|large": "failed(too large)", "auth403|empty": "failed(empty body)", "auth403|large": "failed(too large)",
  "gone|empty": "failed(empty body)", "gone|large": "failed(too large)", "empty|net": "failed(empty body)", "empty|notstarted": "failed(empty body)",
  "empty|large": "failed(too large)", "large|empty": "failed(too large)", "large|net": "failed(too large)",
  "auth403|net": "forbidden", "net|auth403": "forbidden", "notstarted|auth403": "forbidden", "auth403|gone": "forbidden", "gone|auth403": "forbidden",
  // A vault that answered (even 500) beats no answer, whichever leg it was.
  "net|http500": "failed(500)", "http500|net": "failed(500)", "notstarted|http500": "failed(500)", "http500|notstarted": "failed(500)",
  // An HTTP 500 must not outrank a 404 (an answer about the address) on either leg.
  "gone|http500": "unaddressed", "http500|gone": "unaddressed",
  // A tie goes to the first leg (DPoP).
  "net|notstarted": "failed(Failed to fetch)", "notstarted|net": "failed(dpop mint failed)", "gone|net": "unaddressed", "net|gone": "unaddressed", "net|net": "failed(Failed to fetch)", "ok|net": "ok", "net|ok": "ok", "notstarted|ok": "ok",
};
beforeEach(() => { vi.stubGlobal("fetch", vi.fn()); });

describe("legs table", () => {
  for (const d of D) for (const b of B) {
    it(`dpop=${d} bearer=${b}`, async () => {
      legs.dpop = d === "notstarted" ? "throw" : "ok";
      legs.bearer = b === "notstarted" ? "throw" : "ok";
      const q: Array<Response | Error> = [];
      if (d !== "notstarted") q.push(answer(d));
      if (b !== "notstarted" && !(d === "ok") && !(d === "large")) q.push(answer(b));
      (globalThis.fetch as unknown as { mockImplementation: (f: () => Promise<Response>) => void }).mockImplementation(async () => { const a = q.shift()!; if (a instanceof Error) throw a; return a; });
      const o = await downloadFileOutcome("f1", VAULT, { maxBytes: MAX });
      const word = o.kind === "ok" ? "ok" : o.kind === "failed" ? `failed(${o.detail ?? o.status})` : o.kind;
      const key = `${d}|${b}`; if (key in EXPECT) expect(word).toBe(EXPECT[key]);
    });
  }
});

describe("fileFetchMessage words", () => {
  const emptyBody = { kind: "failed", status: 200, url: "u", detail: FILE_EMPTY_BODY } as const;
  it("an empty body says the vault sent no bytes", () => {
    expect(fileFetchMessage(emptyBody, "a.pdf")).toBe('Couldn\'t download "a.pdf" — the vault sent no bytes.');
    expect(fileFetchMessage(emptyBody)).toBe("Couldn't download this file — the vault sent no bytes.");
    expect(fileFetchMessage(emptyBody)).not.toMatch(/200/);
  });
  it("with no name: This file at the start of a sentence, this file inside one", () => {
    expect(fileFetchMessage({ kind: "ok", blob: new Blob([]), url: "u" })).toBe("This file downloaded.");
    expect(fileFetchMessage({ kind: "gone", url: "u" })).toBe("This file is no longer in your vault.");
    expect(fileFetchMessage({ kind: "forbidden", status: 403, url: "u" })).toMatch(/^You're not allowed to read this file right now/);
    expect(fileFetchMessage({ kind: "unaddressed", url: "u" })).toMatch(/^Couldn't tell which vault holds this file /);
    expect(fileFetchMessage({ kind: "failed", status: null, url: "u", detail: null })).toMatch(/^Couldn't reach the vault to download this file /);
    expect(fileFetchMessage({ kind: "failed", status: 500, url: "u", detail: null })).toBe("Couldn't download this file — the vault answered 500.");
  });
  it("a name is quoted wherever it falls", () => {
    expect(fileFetchMessage({ kind: "forbidden", status: 403, url: "u" }, "a.pdf")).toMatch(/^You're not allowed to read "a.pdf" right now/);
    expect(fileFetchMessage({ kind: "gone", url: "u" }, "a.pdf")).toBe('"a.pdf" is no longer in your vault.');
  });
});
