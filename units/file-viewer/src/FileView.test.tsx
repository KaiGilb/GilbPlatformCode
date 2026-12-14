import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { diskMock, outcomeMock, render } from "../test/fakeHost";
import type { ViewFile } from "./host";

import { FileView } from "./FileView";
import { clearFileBytes } from "./fileBytesCache";
import { REAL } from "../test/plainShapes.testkit";

const mk = (over: Partial<ViewFile>): ViewFile => ({
  id: "f1",
  entityUri: "https://v.example/base/e/f1",
  name: "a.txt",
  mediaType: "text/plain",
  byteSize: 100,
  updatedAt: 1,
  ended: false,
  ...over,
});
const ok = (data: BlobPart, type = "") => ({ kind: "ok", blob: new Blob([data], { type }), url: "u" });

let created: Blob[] = [];
let revoked: string[] = [];
beforeEach(() => {
  // The bytes of a file opened are kept for the session; each test starts with none kept.
  clearFileBytes();
  outcomeMock.mockReset();
  diskMock.mockReset();
  created = [];
  revoked = [];
  let n = 0;
  vi.stubGlobal("URL", Object.assign(URL, {
    createObjectURL: (b: Blob) => (created.push(b), `blob:test/${++n}`),
    revokeObjectURL: (u: string) => void revoked.push(u),
  }));
});
afterEach(() => cleanup());

describe("FileView", () => {
  it("shows text as text, never as elements", async () => {
    const evil = '<script>window.x=1</script><img src=x onerror="window.y=1">';
    outcomeMock.mockResolvedValue(ok(evil));
    const { container } = render(<FileView file={mk({})} />);
    await screen.findByTestId("file-view-text");
    expect(container.querySelector("pre")?.textContent).toBe(evil);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(outcomeMock).toHaveBeenCalledWith(mk({}), { maxBytes: 50 * 1024 * 1024 });
  });

  it("shows an image from a blob URL with our MIME, and revokes it", async () => {
    outcomeMock.mockResolvedValue(ok(REAL.png, "text/html"));
    const { container, unmount } = render(<FileView file={mk({ name: "p.png", mediaType: "text/html" })} />);
    const img = await waitFor(() => {
      const el = container.querySelector("img");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(img.getAttribute("src")).toMatch(/^blob:/);
    expect(img.getAttribute("alt")).toBe("p.png");
    expect(created[0]!.type).toBe("image/png");
    unmount();
    expect(revoked).toContain(img.getAttribute("src"));
  });

  it("refuses a picture whose own header claims over 100 million pixels, before any <img> is made", async () => {
    const hex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
    const png = new Uint8Array([...hex("89504e470d0a1a0a0000000d49484452"), ...hex("0000c350"), ...hex("0000c350"), ...hex("0100000000")]);
    outcomeMock.mockResolvedValue(ok(png, "image/png"));
    const { container } = render(<FileView file={mk({ name: "bomb.png", mediaType: "image/png" })} />);
    await waitFor(() => expect(screen.getByText("This picture is too big to show here.")).toBeTruthy());
    expect(container.querySelector("img")).toBeNull();
    expect(created).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
  });

  it("shows Opening... until the picture has decoded, then the picture; a decode that fails gives the can't-show line", async () => {
    let finish!: (ok: boolean) => void;
    const decode = vi.fn(() => new Promise<void>((res, rej) => { finish = (good) => (good ? res() : rej(new Error("bad"))); }));
    Object.defineProperty(HTMLImageElement.prototype, "decode", { configurable: true, writable: true, value: decode });
    outcomeMock.mockResolvedValue(ok(REAL.png, "image/png"));
    const first = render(<FileView file={mk({ name: "p.png", mediaType: "image/png" })} />);
    await waitFor(() => expect(decode).toHaveBeenCalled());
    expect(first.container.querySelector("img")).toBeNull();
    expect(screen.getByText("Opening…")).toBeTruthy();
    await act(async () => finish(true));
    await waitFor(() => expect(first.container.querySelector("img")).not.toBeNull());
    first.unmount();
    const second = render(<FileView file={mk({ id: "f2", name: "q.png", mediaType: "image/png" })} />);
    await waitFor(() => expect(decode).toHaveBeenCalledTimes(2));
    await act(async () => finish(false));
    await waitFor(() => expect(screen.getByText("The app can't show this file yet.")).toBeTruthy());
    expect(second.container.querySelector("img")).toBeNull();
    delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
  });

  it("Full window is a history entry: the system Back closes it and the file stays; Close leaves no entry behind", async () => {
    outcomeMock.mockResolvedValue(ok("hello"));
    const { container } = render(<FileView file={mk({})} />);
    await waitFor(() => expect(container.querySelector("pre")).not.toBeNull());
    const start = window.history.length;
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    expect(container.querySelector('[data-testid="file-view"]')!.getAttribute("data-full")).toBe("true");
    expect(window.history.length).toBe(start + 1);
    await act(async () => {
      window.history.back();
      await new Promise((r) => setTimeout(r, 50));
    });
    await waitFor(() => expect(container.querySelector('[data-testid="file-view"]')!.getAttribute("data-full")).toBe("false"));
    expect(container.querySelector("pre")!.textContent).toBe("hello");
    // Close from inside takes its own entry away again.
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await act(async () => { await new Promise((r) => setTimeout(r, 100)); });
    expect(container.querySelector('[data-testid="file-view"]')!.getAttribute("data-full")).toBe("false");
    expect((window.history.state as Record<string, unknown> | null)?.gilbSheet).toBeFalsy();
  });

  it("an ended file (the vault no longer holds it) says so, with Download and Try again, and no toolbar", async () => {
    outcomeMock.mockResolvedValue({ kind: "gone", url: "u" });
    render(<FileView file={mk({ name: "old.txt", ended: true })} />);
    await waitFor(() => expect(screen.getByText('"old.txt" is no longer in your vault.')).toBeTruthy());
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Full window" })).toBeNull();
  });

  it("says it cannot show an unknown kind, offers Download and fetches nothing", () => {
    render(<FileView file={mk({ name: "a.zip", mediaType: "application/zip" })} />);
    expect(screen.getByText("The app can't show this file yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    expect(diskMock).toHaveBeenCalledWith(expect.objectContaining({ id: "f1", name: "a.zip", entityUri: "https://v.example/base/e/f1" }));
    expect(outcomeMock).not.toHaveBeenCalled();
  });

  it("does not show a kind that has no viewer (an old .doc)", () => {
    render(<FileView file={mk({ name: "a.doc", mediaType: "" })} />);
    expect(screen.getByText("The app can't show this file yet.")).toBeTruthy();
    expect(outcomeMock).not.toHaveBeenCalled();
  });

  it("fetches nothing over 10 MB until Open", async () => {
    outcomeMock.mockResolvedValue(ok("big"));
    render(<FileView file={mk({ byteSize: 11 * 1024 * 1024 })} />);
    expect(outcomeMock).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Open" }).getAttribute("title")).toMatch(/MB/);
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await screen.findByTestId("file-view-text");
    expect(outcomeMock).toHaveBeenCalledTimes(1);
  });

  it("never fetches over 50 MB", () => {
    render(<FileView file={mk({ byteSize: 51 * 1024 * 1024 })} />);
    expect(screen.getByText("This file is too big to show here.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open" })).toBeNull();
    expect(outcomeMock).not.toHaveBeenCalled();
  });

  it("says why on a 403 and offers Try again, which fetches again", async () => {
    outcomeMock.mockResolvedValueOnce({ kind: "forbidden", status: 403, url: "u" });
    render(<FileView file={mk({})} />);
    await screen.findByText(/not allowed to read/);
    expect(screen.getAllByRole("button", { name: "Download" }).length).toBeGreaterThan(0);
    outcomeMock.mockResolvedValueOnce(ok("fine"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("file-view-text");
    expect(outcomeMock).toHaveBeenCalledTimes(2);
  });

  it("refuses binary bytes in a text-named file", async () => {
    outcomeMock.mockResolvedValue(ok(new Uint8Array([1, 0, 2, 0])));
    render(<FileView file={mk({})} />);
    await screen.findByText("The app can't show this file yet.");
  });

  it("drops a late reply for file A when file B is showing", async () => {
    let resolveA: (v: unknown) => void = () => {};
    outcomeMock.mockImplementationOnce(() => new Promise((r) => (resolveA = r)));
    outcomeMock.mockResolvedValueOnce(ok("text of B"));
    const { rerender } = render(<FileView file={mk({ id: "A" })} />);
    rerender(<FileView file={mk({ id: "B", name: "b.txt" })} />);
    await waitFor(() => expect(screen.getByTestId("file-view-text").textContent).toBe("text of B"));
    await act(async () => resolveA(ok("text of A")));
    expect(screen.getByTestId("file-view-text").textContent).toBe("text of B");
  });

  it("does not fetch again when the same file is re-rendered", async () => {
    outcomeMock.mockResolvedValue(ok("x"));
    const { rerender } = render(<FileView file={mk({})} />);
    await screen.findByTestId("file-view-text");
    rerender(<FileView file={{ ...mk({}) }} />);
    expect(outcomeMock).toHaveBeenCalledTimes(1);
  });

  it("Full window keeps the same body element, Esc closes it and focus returns", async () => {
    outcomeMock.mockResolvedValue(ok("hello"));
    render(<FileView file={mk({})} />);
    const body = await screen.findByTestId("file-view-text");
    const full = screen.getByRole("button", { name: "Full window" });
    fireEvent.click(full);
    const dialog = screen.getByRole("dialog", { name: "a.txt" });
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(screen.getByTestId("file-view-text")).toBe(body);
    expect(document.body.style.overflow).toBe("hidden");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Close" })));
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("file-view-text")).toBe(body);
    expect(document.body.style.overflow).not.toBe("hidden");
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Full window" })));
  });

  describe("toolbar icons", () => {
    const iconOf = (name: string) => screen.getByRole("button", { name }).querySelector("svg")!.innerHTML;

    it("draws Fit to the box and Full window differently", async () => {
      outcomeMock.mockResolvedValue(ok(REAL.png));
      render(<FileView file={mk({ name: "p.png", mediaType: "image/png" })} />);
      await screen.findByRole("img");
      expect(iconOf("Fit to the box")).not.toBe(iconOf("Full window"));
    });

    it("zooms out from the size shown now, never up from fit", async () => {
      outcomeMock.mockResolvedValue(ok(REAL.png));
      vi.spyOn(HTMLImageElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 600 } as DOMRect);
      render(<FileView file={mk({ name: "p.png", mediaType: "image/png" })} />);
      const img = await screen.findByRole("img");
      Object.defineProperty(img, "naturalWidth", { value: 2000, configurable: true });
      fireEvent.load(img);
      await waitFor(() => expect((screen.getByRole("button", { name: "Zoom out" }) as HTMLButtonElement).disabled).toBe(false));
      // Shown at 0.3: the step below is 0.25, and the step above is 0.5 (it used to start from 1 and jump to 1.5).
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
      await waitFor(() => expect(screen.getByRole("img").getAttribute("style")).toContain("width: 500px"));
      fireEvent.click(screen.getByRole("button", { name: "Fit to the box" }));
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      await waitFor(() => expect(screen.getByRole("img").getAttribute("style")).toContain("width: 1000px"));
      vi.restoreAllMocks();
    });

    it("uses the top layer for Full window when the browser has one, and leaves it on close", async () => {
      const show = vi.fn();
      const hide = vi.fn();
      Object.assign(HTMLElement.prototype, { showPopover: show, hidePopover: hide });
      try {
        outcomeMock.mockResolvedValue(ok("hello"));
        render(<FileView file={mk({})} />);
        const body = await screen.findByTestId("file-view-text");
        fireEvent.click(screen.getByRole("button", { name: "Full window" }));
        const section = screen.getByTestId("file-view");
        expect(section.getAttribute("popover")).toBe("manual");
        expect(show).toHaveBeenCalledTimes(1);
        expect(screen.getByTestId("file-view-text")).toBe(body);
        // jsdom hides a [popover] that is not open; the browser shows it, so the lookup says hidden:true.
        fireEvent.click(screen.getByRole("button", { name: "Close", hidden: true }));
        expect(hide).toHaveBeenCalledTimes(1);
        expect(section.hasAttribute("popover")).toBe(false);
        expect(section.className).not.toContain("fixed");
      } finally {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).showPopover;
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).hidePopover;
      }
    });

    it("shows a note in the sealed frame, never as text, and keeps the frame through Full window and a re-render", async () => {
      outcomeMock.mockResolvedValue(ok("# Hi <script>1</script>"));
      const f = mk({ name: "n.md", mediaType: "text/markdown" });
      const { rerender, container } = render(<FileView file={f} />);
      const frame = await screen.findByTestId("sealed-frame");
      expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
      expect(container.querySelector("pre")).toBeNull();
      expect(screen.queryByRole("button", { name: /wrap/ })).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: "Full window" }));
      expect(screen.getByTestId("sealed-frame")).toBe(frame);
      rerender(<FileView file={{ ...f }} />);
      expect(screen.getByTestId("sealed-frame")).toBe(frame);
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(screen.getByTestId("sealed-frame")).toBe(frame);
      expect(outcomeMock).toHaveBeenCalledTimes(1);
    });

    it("shows a note over 2 MB, or one that is not text, without the frame", async () => {
      outcomeMock.mockResolvedValueOnce(ok("a".repeat(2 * 1024 * 1024 + 1)));
      const { unmount } = render(<FileView file={mk({ name: "big.md", mediaType: "text/markdown" })} />);
      await screen.findByTestId("file-view-text");
      expect(screen.queryByTestId("sealed-frame")).toBeNull();
      unmount();
      outcomeMock.mockResolvedValueOnce(ok(new Uint8Array([1, 0, 2, 0])));
      render(<FileView file={mk({ id: "f2", name: "bin.md", mediaType: "text/markdown" })} />);
      await screen.findByText("The app can't show this file yet.");
      expect(screen.queryByTestId("sealed-frame")).toBeNull();
    });

    it("shows one link row for a link from the frame: http, https, mailto only, replaced by the next", async () => {
      outcomeMock.mockResolvedValue(ok("# x"));
      render(<FileView file={mk({ name: "n.md", mediaType: "text/markdown" })} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {}); // let the frame's effects attach
      const send = (url: string) =>
        act(() => void window.dispatchEvent(new MessageEvent("message", { data: { type: "link", url }, source: frame.contentWindow })));
      send("javascript:alert(1)");
      send("https://user:pw@evil.example/");
      send("file:///etc/passwd");
      expect(screen.queryByTestId("file-view-link")).toBeNull();
      send("https://a.example/one");
      send("mailto:k@example.com");
      const rows = screen.getAllByTestId("file-view-link");
      expect(rows.length).toBe(1);
      expect(rows[0]!.textContent).toContain("mailto:k@example.com");
      const open = vi.spyOn(window, "open").mockReturnValue(null);
      fireEvent.click(screen.getByRole("button", { name: "Open" }));
      expect(open).toHaveBeenCalledWith("mailto:k@example.com", "_blank", "noopener,noreferrer");
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      expect(screen.queryByTestId("file-view-link")).toBeNull();
      open.mockRestore();
    });

    it("closes Full window when the frame says Esc", async () => {
      outcomeMock.mockResolvedValue(ok("# x"));
      render(<FileView file={mk({ name: "n.md", mediaType: "text/markdown" })} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {}); // let the frame's effects attach
      fireEvent.click(screen.getByRole("button", { name: "Full window" }));
      expect(screen.getByRole("dialog")).toBeTruthy();
      act(() => void window.dispatchEvent(new MessageEvent("message", { data: { type: "esc" }, source: frame.contentWindow })));
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("Try again after a frame failure makes a new frame without a second download", async () => {
      outcomeMock.mockResolvedValue(ok("# x"));
      render(<FileView file={mk({ name: "n.md", mediaType: "text/markdown" })} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {}); // let the frame's effects attach
      act(() => void window.dispatchEvent(new MessageEvent("message", { data: { type: "error", code: "failed" }, source: frame.contentWindow })));
      expect(screen.getByText("The app can't show this file.")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(await screen.findByTestId("sealed-frame")).not.toBe(frame);
      expect(outcomeMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("PDF", () => {
    const pdfFile = () => mk({ name: "d.pdf", mediaType: "application/pdf" });
    const names = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    const fromFrame = (frame: HTMLIFrameElement, data: unknown) =>
      act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));
    async function shownPdf(state: Record<string, number> = { page: 3, pages: 12, scale: 1 }) {
      outcomeMock.mockResolvedValue(ok("%PDF-1.7"));
      render(<FileView file={pdfFile()} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {});
      const post = vi.spyOn(frame.contentWindow!, "postMessage");
      return { frame, post, shown: () => fromFrame(frame, { type: "shown", state }) };
    }

    it("shows a PDF in the sealed frame with Full window and Download only until the first page is shown", async () => {
      const { shown } = await shownPdf();
      expect(names()).toEqual(["Full window", "Download"]);
      shown();
      expect(names()).toEqual(["Previous page", "Next page", "Zoom out", "Zoom in", "Fit width", "Find", "Full window", "Download"]);
    });

    it("has buttons only in the one wrapping row, with the page position in the page buttons' titles", async () => {
      const { shown } = await shownPdf();
      shown();
      const bar = screen.getByTestId("file-view-toolbar");
      // Buttons only, and the one small page box (a control, not text).
      expect([...bar.children].every((c) => c.tagName === "BUTTON" || c.getAttribute("data-testid") === "file-view-page-box")).toBe(true);
      expect(bar.className).toContain("flex-wrap");
      expect(screen.getByRole("button", { name: "Previous page" }).getAttribute("title")).toBe("Page 3 of 12");
      expect(screen.getByRole("button", { name: "Next page" }).getAttribute("title")).toBe("Page 3 of 12");
      expect(screen.getByRole("button", { name: "Zoom in" }).getAttribute("title")).toBe("Zoom in");
    });

    it("sends the page, zoom and fit commands to the frame, and stops at the first and last page", async () => {
      const { frame, post, shown } = await shownPdf({ page: 1, pages: 2, scale: 1 });
      shown();
      expect((screen.getByRole("button", { name: "Previous page" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
      fireEvent.click(screen.getByRole("button", { name: "Fit width" }));
      const sent = post.mock.calls.map((c) => c[0]);
      expect(sent).toContainEqual({ type: "cmd", name: "page", value: 2 });
      expect(sent).toContainEqual({ type: "cmd", name: "zoom", value: 1 });
      expect(sent).toContainEqual({ type: "cmd", name: "zoom", value: -1 });
      expect(sent).toContainEqual({ type: "cmd", name: "fit", value: undefined });
      fromFrame(frame, { type: "state", state: { page: 2, pages: 2, scale: 1 } });
      expect((screen.getByRole("button", { name: "Next page" }) as HTMLButtonElement).disabled).toBe(true);
      expect(screen.getByRole("button", { name: "Previous page" }).getAttribute("title")).toBe("Page 2 of 2");
    });

    it("opens one small Find input in the same row; Enter is next, Shift+Enter previous, Esc closes; the matches are in its title", async () => {
      const { frame, post, shown } = await shownPdf();
      shown();
      fireEvent.click(screen.getByRole("button", { name: "Find" }));
      const input = screen.getByLabelText("Find in the file") as HTMLInputElement;
      expect(input.closest('[data-testid="file-view-toolbar"]')).not.toBeNull();
      expect(input.getAttribute("title")).toBe("Find in the file");
      fireEvent.change(input, { target: { value: "trace" } });
      await waitFor(() => expect(post.mock.calls.map((c) => c[0])).toContainEqual({ type: "cmd", name: "find", value: "trace" }));
      fromFrame(frame, { type: "state", state: { page: 3, pages: 12, scale: 1, matches: 17, match: 2 } });
      expect(input.getAttribute("title")).toBe("2 of 17");
      fireEvent.keyDown(input, { key: "Enter" });
      fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
      const sent = post.mock.calls.map((c) => c[0]);
      expect(sent).toContainEqual({ type: "cmd", name: "findNext", value: undefined });
      expect(sent).toContainEqual({ type: "cmd", name: "findPrev", value: undefined });
      fireEvent.keyDown(input, { key: "Escape" });
      expect(screen.queryByLabelText("Find in the file")).toBeNull();
      expect(post.mock.calls.map((c) => c[0])).toContainEqual({ type: "cmd", name: "findClose", value: undefined });
    });

    it("says there are no matches when the frame counts zero", async () => {
      const { frame, shown } = await shownPdf();
      shown();
      fireEvent.click(screen.getByRole("button", { name: "Find" }));
      const input = screen.getByLabelText("Find in the file");
      fireEvent.change(input, { target: { value: "zzz" } });
      fromFrame(frame, { type: "state", state: { page: 1, pages: 12, scale: 1, matches: 0, match: 0 } });
      expect(input.getAttribute("title")).toBe("No matches");
    });

    it("Esc in the Find box closes Find and does not close Full window", async () => {
      const { shown } = await shownPdf();
      shown();
      fireEvent.click(screen.getByRole("button", { name: "Full window" }));
      fireEvent.click(screen.getByRole("button", { name: "Find" }));
      fireEvent.keyDown(screen.getByLabelText("Find in the file"), { key: "Escape" });
      expect(screen.queryByLabelText("Find in the file")).toBeNull();
      expect(screen.getByRole("dialog")).toBeTruthy();
    });

    it("opens Find when the frame says the find key was pressed there", async () => {
      const { frame, shown } = await shownPdf();
      shown();
      expect(screen.queryByLabelText("Find in the file")).toBeNull();
      fromFrame(frame, { type: "wantFind" });
      expect(screen.getByLabelText("Find in the file")).toBeTruthy();
    });

    it("says a locked PDF is locked, with Download and no Try again", async () => {
      const { frame } = await shownPdf();
      fromFrame(frame, { type: "error", code: "locked" });
      expect(screen.getByText("This PDF is locked with a password.")).toBeTruthy();
      expect(screen.getAllByRole("button", { name: "Download" }).length).toBe(1);
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
    });

    it("says a damaged PDF cannot be read, with Download and no Try again", async () => {
      const { frame } = await shownPdf();
      fromFrame(frame, { type: "error", code: "unreadable" });
      expect(screen.getByText("The app can't read this PDF.")).toBeTruthy();
      expect(screen.getAllByRole("button", { name: "Download" }).length).toBeGreaterThan(0);
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });

    it("keeps the other frame errors' own words and Try again for a PDF", async () => {
      const { frame } = await shownPdf();
      fromFrame(frame, { type: "error", code: "failed" });
      expect(screen.getByText("The app can't show this file.")).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    });

    it("keeps the 50 MB and 10 MB rules for a PDF", async () => {
      render(<FileView file={mk({ name: "big.pdf", mediaType: "application/pdf", byteSize: 51 * 1024 * 1024 })} />);
      expect(screen.getByText("This file is too big to show here.")).toBeTruthy();
      cleanup();
      render(<FileView file={mk({ name: "mid.pdf", mediaType: "application/pdf", byteSize: 11 * 1024 * 1024 })} />);
      expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
      expect(outcomeMock).not.toHaveBeenCalled();
    });

    it("fetches no PDF byte for a text, image or Markdown file, and the PDF bundle only when a PDF opens", async () => {
      const fetchMock = vi.fn(async (_url: unknown) => new Response("x", { status: 404 }));
      vi.stubGlobal("fetch", fetchMock);
      const frameUrls = () => fetchMock.mock.calls.map((c) => String(c[0]));
      try {
        outcomeMock.mockResolvedValue(ok("hello"));
        const t = render(<FileView file={mk({})} />);
        await screen.findByTestId("file-view-text");
        t.unmount();
        outcomeMock.mockResolvedValue(ok(REAL.png));
        const i = render(<FileView file={mk({ id: "i1", name: "p.png", mediaType: "image/png" })} />);
        await screen.findByRole("img");
        i.unmount();
        outcomeMock.mockResolvedValue(ok("# note"));
        const m = render(<FileView file={mk({ id: "m1", name: "n.md", mediaType: "text/markdown" })} />);
        const mf = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
        await act(async () => {});
        fromFrame(mf, { type: "ready" });
        await act(async () => {});
        // Only the Markdown viewer's own files were asked for (its code and its worker); nothing of the PDF viewer's.
        expect(frameUrls().length).toBeGreaterThan(0);
        expect(frameUrls().every((u) => !/pdf/i.test(u))).toBe(true);
        m.unmount();
        fetchMock.mockClear();
        outcomeMock.mockResolvedValue(ok("%PDF-1.7"));
        render(<FileView file={mk({ id: "p1", name: "d.pdf", mediaType: "application/pdf" })} />);
        const pf = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
        await act(async () => {});
        expect(fetchMock).not.toHaveBeenCalled();
        fromFrame(pf, { type: "ready" });
        await act(async () => {});
        expect(frameUrls().some((u) => /fileview.*pdf/i.test(u))).toBe(true);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
  describe("error lines have no toolbar buttons of their own", () => {
    const names = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    const fromFrame = (frame: HTMLIFrameElement, data: unknown) =>
      act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));

    it("a PDF error line shows its own Download once, and no toolbar", async () => {
      outcomeMock.mockResolvedValue(ok("%PDF-1.7"));
      render(<FileView file={mk({ name: "d.pdf", mediaType: "application/pdf" })} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {});
      fromFrame(frame, { type: "shown", state: { page: 1, pages: 2, scale: 1 } });
      expect(names()).toContain("Next page");
      fromFrame(frame, { type: "error", code: "unreadable" });
      expect(names()).toEqual(["Download"]);
      expect(screen.queryByTestId("file-view-toolbar")).toBeNull();
    });

    it("every frame error line is alone: locked, unreadable, too long, broken (Try again is the line's own)", async () => {
      for (const [code, want] of [["locked", ["Download"]], ["unreadable", ["Download"]], ["failed", ["Download", "Try again"]], ["too-big", ["Download"]]] as const) {
        outcomeMock.mockResolvedValue(ok("%PDF-1.7"));
        const { unmount } = render(<FileView file={mk({ name: "d.pdf", mediaType: "application/pdf" })} />);
        const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
        await act(async () => {});
        fromFrame(frame, { type: "error", code });
        expect(names(), code).toEqual(want);
        unmount();
      }
    });

    it("a Markdown error line is alone too", async () => {
      outcomeMock.mockResolvedValue(ok("# x"));
      render(<FileView file={mk({ name: "n.md", mediaType: "text/markdown" })} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {});
      fromFrame(frame, { type: "error", code: "failed" });
      expect(names()).toEqual(["Download", "Try again"]);
    });

    it("in Full window an error line keeps only Close", async () => {
      outcomeMock.mockResolvedValue(ok("%PDF-1.7"));
      render(<FileView file={mk({ name: "d.pdf", mediaType: "application/pdf" })} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {});
      fireEvent.click(screen.getByRole("button", { name: "Full window" }));
      fromFrame(frame, { type: "error", code: "locked" });
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(names().sort()).toEqual(["Close", "Download"]);
    });
  });

  describe("Word", () => {
    const docx = (over: Partial<ViewFile> = {}) => mk({ name: "w.docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ...over });
    const names = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    const fromFrame = (frame: HTMLIFrameElement, data: unknown) =>
      act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));
    async function shownWord(state: Record<string, number> = { page: 2, pages: 5, scale: 1 }) {
      outcomeMock.mockResolvedValue(ok("PK\u0003\u0004"));
      render(<FileView file={docx()} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {});
      const post = vi.spyOn(frame.contentWindow!, "postMessage");
      return { frame, post, shown: () => fromFrame(frame, { type: "shown", state }) };
    }

    it("opens a .docx in the sealed frame with the same toolbar as a PDF", async () => {
      const { shown } = await shownWord();
      expect(names()).toEqual(["Full window", "Download"]);
      shown();
      expect(names()).toEqual(["Previous page", "Next page", "Zoom out", "Zoom in", "Fit width", "Find", "Full window", "Download"]);
      expect(screen.getByRole("button", { name: "Next page" }).getAttribute("title")).toBe("Page 2 of 5");
    });

    it("sends the page, zoom, fit and find commands to the frame", async () => {
      const { frame, post, shown } = await shownWord();
      shown();
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
      fireEvent.click(screen.getByRole("button", { name: "Fit width" }));
      fireEvent.click(screen.getByRole("button", { name: "Find" }));
      fireEvent.change(screen.getByLabelText("Find in the file"), { target: { value: "word" } });
      await waitFor(() => expect(post.mock.calls.map((c) => c[0])).toContainEqual({ type: "cmd", name: "find", value: "word" }));
      const sent = post.mock.calls.map((c) => c[0]);
      expect(sent).toContainEqual({ type: "cmd", name: "page", value: 3 });
      expect(sent).toContainEqual({ type: "cmd", name: "zoom", value: 1 });
      expect(sent).toContainEqual({ type: "cmd", name: "fit", value: undefined });
      fromFrame(frame, { type: "state", state: { page: 2, pages: 5, scale: 1, matches: 4, match: 1 } });
      expect(screen.getByLabelText("Find in the file").getAttribute("title")).toBe("1 of 4");
    });

    it("says a locked document is locked, in its own words, with only the line's Download", async () => {
      const { frame } = await shownWord();
      fromFrame(frame, { type: "error", code: "locked" });
      expect(screen.getByText("This document is locked with a password.")).toBeTruthy();
      expect(names()).toEqual(["Download"]);
    });

    it("says a damaged document cannot be read", async () => {
      const { frame } = await shownWord();
      fromFrame(frame, { type: "error", code: "unreadable" });
      expect(screen.getByText("The app can't read this document.")).toBeTruthy();
      expect(names()).toEqual(["Download"]);
    });

    it("says a document over a limit is too big, with no Try again", async () => {
      const { frame } = await shownWord();
      fromFrame(frame, { type: "error", code: "too-big" });
      expect(screen.getByText("This document is too big to show here.")).toBeTruthy();
      expect(names()).toEqual(["Download"]);
    });

    it("keeps the 50 MB and 10 MB rules for a document", () => {
      render(<FileView file={docx({ byteSize: 51 * 1024 * 1024 })} />);
      expect(screen.getByText("This file is too big to show here.")).toBeTruthy();
      cleanup();
      render(<FileView file={docx({ byteSize: 11 * 1024 * 1024 })} />);
      expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
      expect(outcomeMock).not.toHaveBeenCalled();
    });

    it("fetches the Word bundle only when a Word file opens, and no Word byte for a PDF", async () => {
      const fetchMock = vi.fn(async (_url: unknown) => new Response("x", { status: 404 }));
      vi.stubGlobal("fetch", fetchMock);
      const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));
      try {
        outcomeMock.mockResolvedValue(ok("%PDF-1.7"));
        const p = render(<FileView file={mk({ id: "p1", name: "d.pdf", mediaType: "application/pdf" })} />);
        const pf = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
        await act(async () => {});
        fromFrame(pf, { type: "ready" });
        await act(async () => {});
        expect(urls().length).toBeGreaterThan(0);
        expect(urls().every((u) => !/word|docx/i.test(u))).toBe(true);
        p.unmount();
        fetchMock.mockClear();
        outcomeMock.mockResolvedValue(ok("PK"));
        render(<FileView file={docx({ id: "w1" })} />);
        const wf = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
        await act(async () => {});
        expect(fetchMock).not.toHaveBeenCalled();
        fromFrame(wf, { type: "ready" });
        await act(async () => {});
        expect(urls().some((u) => /word/i.test(u))).toBe(true);
        expect(urls().every((u) => !/pdf/i.test(u))).toBe(true);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  describe("Excel and PowerPoint", () => {
    const xlsx = (over: Partial<ViewFile> = {}) => mk({ name: "s.xlsx", mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ...over });
    const pptx = (over: Partial<ViewFile> = {}) => mk({ name: "d.pptx", mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", ...over });
    const names = () => screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    const fromFrame = (frame: HTMLIFrameElement, data: unknown) =>
      act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));
    async function shown(file: ViewFile, state: Record<string, number | string>) {
      outcomeMock.mockResolvedValue(ok("PK\u0003\u0004"));
      render(<FileView file={file} />);
      const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
      await act(async () => {});
      const post = vi.spyOn(frame.contentWindow!, "postMessage");
      return { frame, post, shown: () => fromFrame(frame, { type: "shown", state }) };
    }

    it("opens a .xlsx and a .xlsm in the sealed frame (no page buttons)", async () => {
      const { shown: show } = await shown(xlsx(), { sheet: 2, sheets: 5, sheetName: "Costs", scale: 1 });
      expect(names()).toEqual(["Full window", "Download"]);
      show();
      expect(names()).toEqual(["Previous sheet", "Next sheet", "Zoom out", "Zoom in", "Find", "Full window", "Download"]);
      expect(screen.getByRole("button", { name: "Next sheet" }).getAttribute("title")).toBe("Sheet 2 of 5: Costs");
      expect(screen.getByRole("button", { name: "Previous sheet" }).getAttribute("title")).toBe("Sheet 2 of 5: Costs");
      cleanup();
      outcomeMock.mockResolvedValue(ok("PK"));
      render(<FileView file={xlsx({ name: "m.xlsm" })} />);
      expect(await screen.findByTestId("sealed-frame")).toBeTruthy();
    });

    it("sends the sheet, zoom and find commands to the frame, and stops at the first and last sheet", async () => {
      const first = await shown(xlsx(), { sheet: 1, sheets: 3, sheetName: "A", scale: 1 });
      first.shown();
      expect((screen.getByRole("button", { name: "Previous sheet" }) as HTMLButtonElement).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Next sheet" }));
      fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
      fireEvent.click(screen.getByRole("button", { name: "Find" }));
      fireEvent.change(screen.getByLabelText("Find in the file"), { target: { value: "total" } });
      await waitFor(() => expect(first.post.mock.calls.map((c) => c[0])).toContainEqual({ type: "cmd", name: "find", value: "total" }));
      const sent = first.post.mock.calls.map((c) => c[0]);
      expect(sent).toContainEqual({ type: "cmd", name: "nextSheet", value: undefined });
      expect(sent).toContainEqual({ type: "cmd", name: "zoom", value: -1 });
      fromFrame(first.frame, { type: "state", state: { sheet: 3, sheets: 3, sheetName: "C", scale: 1 } });
      expect((screen.getByRole("button", { name: "Next sheet" }) as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByRole("button", { name: "Previous sheet" }) as HTMLButtonElement).disabled).toBe(false);
    });

    it("downloads the file when the frame's own line (a sheet too big) asks for it, and keeps the toolbar", async () => {
      const { frame, shown: show } = await shown(xlsx(), { sheet: 1, sheets: 3, sheetName: "A", scale: 1 });
      show();
      fromFrame(frame, { type: "state", state: { sheet: 2, sheets: 3, sheetName: "Big", scale: 1, sheetLine: true } });
      fromFrame(frame, { type: "wantDownload" });
      expect(diskMock).toHaveBeenCalledWith(expect.objectContaining({ id: "f1", name: "s.xlsx", entityUri: "https://v.example/base/e/f1" }));
      expect(names()).toContain("Next sheet");
    });

    it("says a locked workbook is locked, a damaged one cannot be read, and a too big one is too big", async () => {
      const { frame } = await shown(xlsx(), { sheet: 1, sheets: 1, sheetName: "A", scale: 1 });
      fromFrame(frame, { type: "error", code: "locked" });
      expect(screen.getByText("This workbook is locked with a password.")).toBeTruthy();
      expect(names()).toEqual(["Download"]);
      cleanup();
      const b = await shown(xlsx({ id: "f2" }), { sheet: 1, sheets: 1, sheetName: "A", scale: 1 });
      fromFrame(b.frame, { type: "error", code: "unreadable" });
      expect(screen.getByText("The app can't read this workbook.")).toBeTruthy();
      cleanup();
      const c = await shown(xlsx({ id: "f3" }), { sheet: 1, sheets: 1, sheetName: "A", scale: 1 });
      fromFrame(c.frame, { type: "error", code: "too-big" });
      expect(screen.getByText("This workbook is too big to show here.")).toBeTruthy();
      expect(names()).toEqual(["Download"]);
    });

    it("opens a .pptx with slide buttons, zoom, fit width and find", async () => {
      const { frame, post, shown: show } = await shown(pptx(), { slide: 3, slides: 24, scale: 1 });
      expect(names()).toEqual(["Full window", "Download"]);
      show();
      expect(names()).toEqual(["Previous slide", "Next slide", "Zoom out", "Zoom in", "Fit width", "Find", "Full window", "Download"]);
      expect(screen.getByRole("button", { name: "Next slide" }).getAttribute("title")).toBe("Slide 3 of 24");
      fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
      fireEvent.click(screen.getByRole("button", { name: "Previous slide" }));
      fireEvent.click(screen.getByRole("button", { name: "Fit width" }));
      const sent = post.mock.calls.map((c) => c[0]);
      expect(sent).toContainEqual({ type: "cmd", name: "slide", value: 4 });
      // Previous counts from the slide last asked for (4), not from the last state the frame sent (3).
      expect(sent).toContainEqual({ type: "cmd", name: "slide", value: 3 });
      expect(sent).toContainEqual({ type: "cmd", name: "fit", value: undefined });
      fromFrame(frame, { type: "state", state: { slide: 24, slides: 24, scale: 1 } });
      expect((screen.getByRole("button", { name: "Next slide" }) as HTMLButtonElement).disabled).toBe(true);
    });

    it("says a locked deck is locked, a damaged one cannot be read, and a too big one is too big", async () => {
      const { frame } = await shown(pptx(), { slide: 1, slides: 1, scale: 1 });
      fromFrame(frame, { type: "error", code: "locked" });
      expect(screen.getByText("This presentation is locked with a password.")).toBeTruthy();
      expect(names()).toEqual(["Download"]);
      cleanup();
      const b = await shown(pptx({ id: "f2" }), { slide: 1, slides: 1, scale: 1 });
      fromFrame(b.frame, { type: "error", code: "unreadable" });
      expect(screen.getByText("The app can't read this presentation.")).toBeTruthy();
      cleanup();
      const c = await shown(pptx({ id: "f3" }), { slide: 1, slides: 1, scale: 1 });
      fromFrame(c.frame, { type: "error", code: "too-big" });
      expect(screen.getByText("This presentation is too big to show here.")).toBeTruthy();
    });

    it("keeps the 50 MB and 10 MB rules for a workbook and a deck", () => {
      for (const make of [xlsx, pptx]) {
        render(<FileView file={make({ byteSize: 51 * 1024 * 1024 })} />);
        expect(screen.getByText("This file is too big to show here.")).toBeTruthy();
        cleanup();
        render(<FileView file={make({ byteSize: 11 * 1024 * 1024 })} />);
        expect(screen.getByRole("button", { name: "Open" })).toBeTruthy();
        cleanup();
      }
      expect(outcomeMock).not.toHaveBeenCalled();
    });

    it("fetches each bundle only when its kind opens, and none for the others", async () => {
      const fetchMock = vi.fn(async (_url: unknown) => new Response("x", { status: 404 }));
      vi.stubGlobal("fetch", fetchMock);
      const urls = () => fetchMock.mock.calls.map((c) => String(c[0]));
      const openAndReady = async (file: ViewFile) => {
        outcomeMock.mockResolvedValue(ok("PK"));
        const r = render(<FileView file={file} />);
        const f = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
        await act(async () => {});
        expect(fetchMock).not.toHaveBeenCalled();
        fromFrame(f, { type: "ready" });
        await act(async () => {});
        const seen = urls();
        r.unmount();
        fetchMock.mockClear();
        return seen;
      };
      try {
        const excel = await openAndReady(xlsx({ id: "x1" }));
        expect(excel.some((u) => /excel/i.test(u))).toBe(true);
        expect(excel.every((u) => !/powerpoint|word|pdf/i.test(u))).toBe(true);
        const ppt = await openAndReady(pptx({ id: "p1" }));
        expect(ppt.some((u) => /powerpoint/i.test(u))).toBe(true);
        expect(ppt.every((u) => !/excel|word|pdf/i.test(u))).toBe(true);
        // Text, an image, Markdown and a PDF fetch neither.
        for (const f of [mk({ id: "t1" }), mk({ id: "m1", name: "n.md", mediaType: "text/markdown" })]) {
          outcomeMock.mockResolvedValue(ok("hello"));
          const r = render(<FileView file={f} />);
          await act(async () => {});
          expect(urls().every((u) => !/excel|powerpoint/i.test(u))).toBe(true);
          r.unmount();
        }
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
