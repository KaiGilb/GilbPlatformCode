// The host's three members make the calls the source app made, with the arguments the source passed.
import { describe, expect, it, vi } from "vitest";
import type { ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";

vi.mock("./readFile", () => ({ downloadFileOutcome: vi.fn(async () => ({ kind: "gone", url: "read" })), FILE_RESOURCE_URL: vi.fn() }));
vi.mock("./saveFile", () => ({ downloadFileToDisk: vi.fn(async () => ({ kind: "gone", url: "save" })) }));
vi.mock("./fetchMessage", () => ({ fileFetchMessage: vi.fn(() => "the words") }));

import { downloadFileOutcome } from "./readFile";
import { downloadFileToDisk } from "./saveFile";
import { fileFetchMessage } from "./fetchMessage";
import { gilbPlatformFileViewHost } from "./host";

const file: ViewFile = { id: "f1", entityUri: "https://v.example.test/base/e/f1", name: "a.pdf", mediaType: "application/pdf", byteSize: 9, updatedAt: 1, ended: false };

describe("gilbPlatformFileViewHost", () => {
  it("readFile: downloadFileOutcome(file.id, file.entityUri ?? null, { maxBytes })", async () => {
    const out = await gilbPlatformFileViewHost().readFile(file, { maxBytes: 1234 });
    expect(downloadFileOutcome).toHaveBeenCalledWith("f1", "https://v.example.test/base/e/f1", { maxBytes: 1234 });
    expect(out).toEqual({ kind: "gone", url: "read" });
  });
  it("readFile: an entity URI that is missing is passed as null", async () => {
    await gilbPlatformFileViewHost().readFile({ ...file, entityUri: undefined as unknown as string }, { maxBytes: 5 });
    expect(downloadFileOutcome).toHaveBeenLastCalledWith("f1", null, { maxBytes: 5 });
  });
  it("saveFile: downloadFileToDisk(file.id, file.name, file.entityUri ?? null), with no bound", async () => {
    const out = await gilbPlatformFileViewHost().saveFile(file);
    expect(downloadFileToDisk).toHaveBeenCalledWith("f1", "a.pdf", "https://v.example.test/base/e/f1");
    expect(out).toEqual({ kind: "gone", url: "save" });
    await gilbPlatformFileViewHost().saveFile({ ...file, entityUri: undefined as unknown as string });
    expect(downloadFileToDisk).toHaveBeenLastCalledWith("f1", "a.pdf", null);
  });
  it("fetchMessage: fileFetchMessage(outcome, name)", () => {
    const outcome = { kind: "gone", url: "u" } as const;
    expect(gilbPlatformFileViewHost().fetchMessage(outcome, "a.pdf")).toBe("the words");
    expect(fileFetchMessage).toHaveBeenCalledWith(outcome, "a.pdf");
  });
  it("has exactly the three members the viewer reads", () => {
    expect(Object.keys(gilbPlatformFileViewHost()).sort()).toEqual(["fetchMessage", "readFile", "saveFile"]);
  });
});
