// fileFetchMessage: the sentence for each outcome. A named copy of the source's, which differs from the library's `file-words` version:
// the source writes "this file" inside a sentence and "This file" at the start of one, and it has a sentence for an empty body.
import { describe, expect, it } from "vitest";
import { FILE_EMPTY_BODY } from "@kaigilb/gilbplatformcode-file-viewer";
import { fileFetchMessage } from "./fetchMessage";

const url = "https://v.example.test/files/f1";

describe("fileFetchMessage", () => {
  it("names the file when given one", () => {
    expect(fileFetchMessage({ kind: "ok", blob: new Blob([]), url }, "a.pdf")).toBe('"a.pdf" downloaded.');
    expect(fileFetchMessage({ kind: "gone", url }, "a.pdf")).toBe('"a.pdf" is no longer in your vault.');
    expect(fileFetchMessage({ kind: "unaddressed", url }, "a.pdf")).toBe('Couldn\'t tell which vault holds "a.pdf" — nothing was read, so its bytes may still be there.');
    expect(fileFetchMessage({ kind: "forbidden", status: 403, url }, "a.pdf")).toBe('You\'re not allowed to read "a.pdf" right now (403). Sign in, or ask the vault\'s owner for access.');
    expect(fileFetchMessage({ kind: "failed", status: 500, url, detail: null }, "a.pdf")).toBe('Couldn\'t download "a.pdf" — the vault answered 500.');
    expect(fileFetchMessage({ kind: "failed", status: null, url, detail: null }, "a.pdf")).toBe('Couldn\'t reach the vault to download "a.pdf" — check your connection and try again.');
    expect(fileFetchMessage({ kind: "failed", status: 200, url, detail: FILE_EMPTY_BODY }, "a.pdf")).toBe('Couldn\'t download "a.pdf" — the vault sent no bytes.');
  });
  it("says 'this file' inside a sentence and 'This file' at the start of one when there is no name", () => {
    expect(fileFetchMessage({ kind: "ok", blob: new Blob([]), url })).toBe("This file downloaded.");
    expect(fileFetchMessage({ kind: "unaddressed", url })).toBe("Couldn't tell which vault holds this file — nothing was read, so its bytes may still be there.");
    expect(fileFetchMessage({ kind: "forbidden", status: 401, url })).toBe("You're not allowed to read this file right now (401). Sign in, or ask the vault's owner for access.");
  });
  it("a failure that is not an empty body is not worded as one", () => {
    expect(fileFetchMessage({ kind: "failed", status: 200, url, detail: "too large" }, "a.pdf")).toBe('Couldn\'t download "a.pdf" — the vault answered 200.');
  });
});
