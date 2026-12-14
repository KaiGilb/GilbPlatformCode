// The README's example, rendered: its text is the file test/example.tsx, pinned here so the README cannot drift from code that ran.
// The real viewer and the real host draw a text file the vault serves, and Download saves it through the host.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearFileBytes, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import readme from "../README.md?raw";
import example from "../test/example.tsx?raw";
import { Viewer, onSignOut } from "../test/example";
import { setAuth } from "../test/authHost";

const file: ViewFile = { id: "f1", entityUri: "https://v.example.test/base/e/f1", name: "notes.txt", mediaType: "text/plain", byteSize: 5, updatedAt: 1, ended: false };

beforeEach(() => {
  setAuth();
  clearFileBytes();
});

describe("the README example", () => {
  it("is in the README word for word, with the package's names for the entries", () => {
    const asReadme = example.replaceAll("test/example.tsx", "test/example.tsx").trim();
    expect(readme).toContain(asReadme);
  });

  it("shows the file the vault serves, asked for at the vault's own address", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response("hello", { status: 200, headers: { "content-type": "text/plain" } }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Viewer file={file} />);
    await screen.findByTestId("file-view-text");
    expect(screen.getByTestId("file-view-text").textContent).toBe("hello");
    expect(fetchMock.mock.calls[0]![0]).toBe("https://v.example.test/files/f1");
  });

  it("says the platform host's sentence when the file is gone", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    render(<Viewer file={file} />);
    await screen.findByText('"notes.txt" is no longer in your vault.');
  });

  it("saves through the host: Download reads the file again and clicks a link with its name", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("hello", { status: 200, headers: { "content-type": "text/plain" } })));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("notes.txt");
    });
    render(<Viewer file={file} />);
    await screen.findByTestId("file-view-text");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  });

  it("onSignOut empties the viewer's kept bytes (the file is read again)", async () => {
    const fetchMock = vi.fn(async () => new Response("hello", { status: 200, headers: { "content-type": "text/plain" } }));
    vi.stubGlobal("fetch", fetchMock);
    const first = render(<Viewer file={file} />);
    await screen.findByTestId("file-view-text");
    first.unmount();
    onSignOut();
    render(<Viewer file={file} />);
    await screen.findByTestId("file-view-text");
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});
