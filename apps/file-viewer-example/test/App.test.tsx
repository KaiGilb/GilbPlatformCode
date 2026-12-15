import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FileView, FileViewHostContext } from "@kaigilb/gilbplatformcode-file-viewer";
import { App } from "../src/App";
import { fakeFileViewHost, fakeFiles } from "../src/fakeHost";
import { sampleRows, stubPage } from "./helpers";

function open(name: string) {
  const asked = stubPage();
  render(<App files={fakeFiles(sampleRows())} host={fakeFileViewHost()} line="test" path="/" />);
  const row = screen.getAllByTestId("file-row").find((r) => r.getAttribute("data-file") === name)!;
  fireEvent.click(row);
  return { asked: asked.asked };
}

describe("the file list", () => {
  it("lists the eight samples, then the five files that stand for a vault's answers", () => {
    stubPage();
    render(<App files={fakeFiles(sampleRows())} host={fakeFileViewHost()} line="test" path="/" />);
    const names = screen.getAllByTestId("file-row").map((r) => r.getAttribute("data-file"));
    expect(names).toEqual([
      "hello.txt", "notes.md", "shapes.svg", "photo.png", "report.pdf", "letter.docx", "budget.xlsx", "slides.pptx",
      "too-big-when-read.txt", "gone.txt", "locked.txt", "listed-over-the-limit.bin", "empty.txt",
    ]);
    expect(screen.getByTestId("pick-one")).toBeTruthy();
  });
  it("says so when the vault lists no files", () => {
    render(<App files={[]} host={fakeFileViewHost()} line="test" path="/" />);
    expect(screen.getByTestId("no-files").textContent).toBe("This vault lists no files.");
  });
  it("says why when the list could not be read", () => {
    render(<App files={[]} host={fakeFileViewHost()} line="test" path="/" problem="Could not list the files of ann: down" />);
    expect(screen.getByRole("alert").textContent).toBe("Could not list the files of ann: down");
    expect(screen.queryByTestId("no-files")).toBeNull();
  });
  it("shows Show more files and Sign out only when live mode gives them", () => {
    const { rerender } = render(<App files={[]} host={fakeFileViewHost()} line="test" path="/" />);
    expect(screen.queryByTestId("more-files")).toBeNull();
    expect(screen.queryByText("Sign out")).toBeNull();
    const more = vi.fn();
    const out = vi.fn();
    rerender(<App files={[]} host={fakeFileViewHost()} line="test" path="/" onMore={more} onSignOut={out} />);
    fireEvent.click(screen.getByTestId("more-files"));
    fireEvent.click(screen.getByText("Sign out"));
    expect(more).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenCalledTimes(1);
  });
});

describe("each sample reaches its viewer", () => {
  it("hello.txt is drawn in the page as text", async () => {
    const { asked } = open("hello.txt");
    const text = await screen.findByTestId("file-view-text");
    expect(text.textContent).toContain("Hello from the file viewer example.");
    expect(asked).toContain("/samples/hello.txt");
  });
  it("photo.png is drawn in the page as a picture", async () => {
    open("photo.png");
    await waitFor(() => expect(document.querySelector('[data-testid="file-view"] img')).not.toBeNull());
  });
  for (const name of ["notes.md", "shapes.svg", "report.pdf", "letter.docx", "budget.xlsx", "slides.pptx"]) {
    it(`${name} is drawn in a sealed frame (script only, no origin)`, async () => {
      const { asked } = open(name);
      await waitFor(() => expect(document.querySelector('[data-testid="file-view"] iframe')).not.toBeNull());
      const frame = document.querySelector('[data-testid="file-view"] iframe')!;
      expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
      expect(asked).toContain(`/samples/${name}`);
    });
  }
});

describe("what the viewer says when the host cannot give the bytes", () => {
  it("a file the host finds too large when it reads it: 'This file is too big to show here.'", async () => {
    open("too-big-when-read.txt");
    await screen.findByText("This file is too big to show here.");
  });
  it("a file listed over the limit is not asked for at all, and has Download", async () => {
    const { asked } = open("listed-over-the-limit.bin");
    const line = await screen.findByTestId("file-view-line");
    expect(within(line).getByRole("button", { name: "Download" })).toBeTruthy();
    expect(asked.filter((u) => u.includes("listed-over"))).toEqual([]);
  });
  it("a file the vault says is gone says it is no longer in the vault", async () => {
    open("gone.txt");
    await screen.findByText('"gone.txt" is no longer in your vault.');
  });
  it("a file the person may not read is a denial, not an absence", async () => {
    open("locked.txt");
    const line = await screen.findByTestId("file-view-line");
    expect(line.textContent).toMatch(/not allowed to read "locked.txt"/);
    expect(line.textContent).not.toMatch(/no longer in your vault/);
  });
  it("a file listed with 0 bytes says it is empty and is not asked for", async () => {
    const { asked } = open("empty.txt");
    await screen.findByText("This file is empty.");
    expect(asked.filter((u) => u.includes("empty.txt"))).toEqual([]);
  });
  it("Download saves a sample through the host: a link with the file's name is clicked", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("hello.txt");
    });
    open("hello.txt");
    await screen.findByTestId("file-view-text");
    await userEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(click).toHaveBeenCalledTimes(1));
  });
});

describe("the viewer needs its host", () => {
  it("a FileView with no provider throws the error that names the context", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const file = fakeFiles(sampleRows())[0]!;
    expect(() => render(<FileView file={file} />)).toThrow("file-viewer: wrap the app in <FileViewHostContext.Provider value={host}>");
    quiet.mockRestore();
  });
  it("the app gives it one: a file opens through the app's provider", async () => {
    open("hello.txt");
    await screen.findByTestId("file-view-text");
    expect(FileViewHostContext).toBeTruthy();
  });
});

describe("the licences page", () => {
  it("/licences shows the list from licences.json, with a way back", async () => {
    stubPage();
    render(<App files={[]} host={fakeFileViewHost()} line="test" path="/licences" />);
    await screen.findByRole("button", { name: /made-up-part/ });
    const back = screen.getByTestId("licences-back");
    expect(back.getAttribute("href")).toBe("/");
    expect(screen.queryByTestId("file-row")).toBeNull();
  });
  it("the files page links to it", () => {
    render(<App files={[]} host={fakeFileViewHost()} line="test" path="/" />);
    expect(screen.getByTestId("licences-link").getAttribute("href")).toBe("/licences");
  });
});
