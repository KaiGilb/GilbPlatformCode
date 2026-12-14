// The host seam: the viewer gets everything outside itself through FileViewHostContext, and says so when there is none.
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { FileView } from "./FileView";
import { clearFileBytes } from "./fileBytesCache";
import { FILE_EMPTY_BODY, FILE_TOO_LARGE, FileViewHostContext, useFileViewHost, type FileFetchOutcome, type FileViewHost, type ViewFile } from "./host";
import { MAX_VIEW_BYTES } from "./kind";

const file: ViewFile = { id: "f1", entityUri: "https://v.example/base/e/f1", name: "a.txt", mediaType: "text/plain", byteSize: 100, updatedAt: 1, ended: false };
const ok = (data: BlobPart): FileFetchOutcome => ({ kind: "ok", blob: new Blob([data]), url: "u" });

function makeHost(over: Partial<FileViewHost> = {}) {
  const host = {
    readFile: vi.fn(async (_f: ViewFile, _o: { maxBytes: number }) => ok("hello")),
    saveFile: vi.fn(async (_f: ViewFile) => ok("")),
    fetchMessage: vi.fn((_o: FileFetchOutcome, name?: string | null) => `host sentence for ${name ?? "no name"}`),
    ...over,
  };
  const wrapper = ({ children }: { children: ReactNode }) => <FileViewHostContext.Provider value={host}>{children}</FileViewHostContext.Provider>;
  return { host, wrapper };
}

beforeEach(() => clearFileBytes());

describe("with no host", () => {
  it("useFileViewHost throws a message that names the context", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => renderHook(() => useFileViewHost())).toThrow("file-viewer: wrap the app in <FileViewHostContext.Provider value={host}>");
  });

  it("FileView throws the same message when drawn outside a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<FileView file={file} />)).toThrow("file-viewer: wrap the app in <FileViewHostContext.Provider value={host}>");
  });

  it("useFileViewHost gives back the host in the provider", () => {
    const { host, wrapper } = makeHost();
    expect(renderHook(() => useFileViewHost(), { wrapper }).result.current).toBe(host);
  });
});

describe("readFile", () => {
  it("is called once with the file and the 50 MB limit, and its bytes are shown", async () => {
    const { host, wrapper } = makeHost();
    render(<FileView file={file} />, { wrapper });
    await screen.findByTestId("file-view-text");
    expect(host.readFile).toHaveBeenCalledTimes(1);
    expect(host.readFile).toHaveBeenCalledWith(file, { maxBytes: MAX_VIEW_BYTES });
    expect(MAX_VIEW_BYTES).toBe(50 * 1024 * 1024);
  });

  it("an answer of too large is the viewer's own line, not the host's sentence", async () => {
    const { host, wrapper } = makeHost({ readFile: vi.fn(async () => ({ kind: "failed", status: 200, url: "u", detail: FILE_TOO_LARGE }) as FileFetchOutcome) });
    render(<FileView file={file} />, { wrapper });
    await screen.findByText("This file is too big to show here.");
    expect(host.fetchMessage).not.toHaveBeenCalled();
  });

  it("an answer with no bytes is the viewer's own line, not the host's sentence", async () => {
    const { host, wrapper } = makeHost({ readFile: vi.fn(async () => ({ kind: "failed", status: 200, url: "u", detail: FILE_EMPTY_BODY }) as FileFetchOutcome) });
    render(<FileView file={file} />, { wrapper });
    await screen.findByText("The app can't read this file.");
    expect(host.fetchMessage).not.toHaveBeenCalled();
  });

  it("any other failed answer is worded by the host's fetchMessage, with the file's name", async () => {
    const outcome: FileFetchOutcome = { kind: "forbidden", status: 403, url: "u" };
    const { host, wrapper } = makeHost({ readFile: vi.fn(async () => outcome) });
    render(<FileView file={file} />, { wrapper });
    await screen.findByText("host sentence for a.txt");
    expect(host.fetchMessage).toHaveBeenCalledWith(outcome, "a.txt");
  });

  it("a read that throws is a failed answer with no status, worded by the host", async () => {
    const { host, wrapper } = makeHost({ readFile: vi.fn(async () => { throw new Error("offline"); }) });
    render(<FileView file={file} />, { wrapper });
    await screen.findByText("host sentence for a.txt");
    expect(host.fetchMessage).toHaveBeenCalledWith({ kind: "failed", status: null, url: "", detail: null }, "a.txt");
  });
});

describe("saveFile", () => {
  it("is called with the file when Download is pressed, and an ok answer shows no sentence", async () => {
    const { host, wrapper } = makeHost();
    render(<FileView file={file} />, { wrapper });
    await screen.findByTestId("file-view-text");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(host.saveFile).toHaveBeenCalledTimes(1));
    expect(host.saveFile).toHaveBeenCalledWith(file);
    expect(host.fetchMessage).not.toHaveBeenCalled();
  });

  it("a refused save shows the host's sentence for it", async () => {
    const outcome: FileFetchOutcome = { kind: "failed", status: 500, url: "u", detail: null };
    const { host, wrapper } = makeHost({ saveFile: vi.fn(async () => outcome) });
    render(<FileView file={file} />, { wrapper });
    await screen.findByTestId("file-view-text");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await screen.findByText("host sentence for a.txt");
    expect(host.fetchMessage).toHaveBeenCalledWith(outcome, "a.txt");
  });

  it("a save that throws shows the viewer's own line", async () => {
    const { wrapper } = makeHost({ saveFile: vi.fn(async () => { throw new Error("blocked"); }) });
    render(<FileView file={file} />, { wrapper });
    await screen.findByTestId("file-view-text");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await screen.findByText("Couldn't download this file — try again.");
  });
});
