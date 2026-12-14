// The README's example host, rendered: its text is the file test/exampleHost.tsx, pinned here so the README cannot drift from code that ran.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import readme from "../README.md?raw";
import example from "../test/exampleHost.tsx?raw";
import { Viewer } from "../test/exampleHost";
import { clearFileBytes } from "./index";
import type { ViewFile } from "./index";

const file: ViewFile = { id: "a b", entityUri: "", name: "notes.txt", mediaType: "text/plain", byteSize: 5, updatedAt: 1, ended: false };

beforeEach(() => clearFileBytes());

describe("the README example", () => {
  it("is in the README word for word, with the package's name for the entry", () => {
    expect(readme).toContain(example.replaceAll('"../src/index"', '"@kaigilb/gilbplatformcode-file-viewer"').trim());
  });

  it("shows the file its host read, and asks for it at the host's address", async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response("hello", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<Viewer file={file} />);
    await screen.findByTestId("file-view-text");
    expect(screen.getByTestId("file-view-text").textContent).toBe("hello");
    expect(fetchMock).toHaveBeenCalledWith("/files/a%20b");
    vi.unstubAllGlobals();
  });

  it("saves through the host: Download reads the file again and clicks a link with its name", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("hello", { status: 200 })));
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("notes.txt");
    });
    render(<Viewer file={file} />);
    await screen.findByTestId("file-view-text");
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });

  it("says the host's sentence when the file is gone", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    render(<Viewer file={file} />);
    await screen.findByText('"notes.txt" is no longer here.');
    vi.unstubAllGlobals();
  });
});
