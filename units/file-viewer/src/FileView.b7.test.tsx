// What the tester, the scaling check and the usability check found, one test each.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { diskMock, outcomeMock, render } from "../test/fakeHost";
import type { ViewFile } from "./host";

import { FileView } from "./FileView";
import { clearFileBytes, fileBytesKept } from "./fileBytesCache";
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
const fromFrame = (frame: HTMLIFrameElement, data: unknown) =>
  act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));

beforeEach(() => {
  clearFileBytes();
  outcomeMock.mockReset();
  diskMock.mockReset();
});
afterEach(() => cleanup());

describe("a file with no bytes", () => {
  it("shows an empty box and a quiet line for an empty text file, and fetches nothing", () => {
    render(<FileView file={mk({ byteSize: 0 })} />);
    expect(screen.getByTestId("file-view-box").textContent).toBe("This file is empty.");
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.queryByText(/check your connection/)).toBeNull();
    expect(outcomeMock).not.toHaveBeenCalled();
  });

  it("does the same for an empty Markdown note, with no frame", () => {
    render(<FileView file={mk({ name: "n.md", mediaType: "text/markdown", byteSize: 0 })} />);
    expect(screen.getByTestId("file-view-box").textContent).toBe("This file is empty.");
    expect(screen.queryByTestId("sealed-frame")).toBeNull();
    expect(outcomeMock).not.toHaveBeenCalled();
  });

  it.each([
    ["d.pdf", "application/pdf"],
    ["w.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ["x.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["p.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
    ["p.png", "image/png"],
  ])("says %s is empty, with Download and no Try again", (name, mediaType) => {
    render(<FileView file={mk({ name, mediaType, byteSize: 0 })} />);
    expect(screen.getByText("This file is empty.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByText(/check your connection/)).toBeNull();
    expect(outcomeMock).not.toHaveBeenCalled();
  });

  it("says The app can't read a file the door returns with no bytes when it is listed larger, not the connection line", async () => {
    outcomeMock.mockResolvedValue({ kind: "failed", status: 200, url: "u", detail: "empty body" });
    render(<FileView file={mk({ byteSize: 100 })} />);
    await screen.findByText("The app can't read this file.");
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.queryByText(/check your connection/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("says the same for an ok answer with an empty body", async () => {
    outcomeMock.mockResolvedValue(ok(""));
    render(<FileView file={mk({ name: "d.pdf", mediaType: "application/pdf", byteSize: 100 })} />);
    await screen.findByText("The app can't read this file.");
  });

  it("an ended file with no bytes listed still asks the vault, so it can say it is gone", async () => {
    outcomeMock.mockResolvedValue({ kind: "gone", url: "u" });
    render(<FileView file={mk({ byteSize: 0, ended: true })} />);
    await screen.findByText('"a.txt" is no longer in your vault.');
  });
});

describe("the same file is not read twice in a session", () => {
  it("reads a file once, however often it is opened again", async () => {
    outcomeMock.mockResolvedValue(ok("hello"));
    const first = render(<FileView file={mk({})} />);
    await screen.findByTestId("file-view-text");
    first.unmount();
    render(<FileView file={mk({})} />);
    await waitFor(() => expect(screen.getByTestId("file-view-text").textContent).toBe("hello"));
    expect(outcomeMock).toHaveBeenCalledTimes(1);
    expect(fileBytesKept().files).toBe(1);
  });

  it("reads it again when the file was written again (its write time changed)", async () => {
    outcomeMock.mockResolvedValueOnce(ok("old"));
    const first = render(<FileView file={mk({})} />);
    await waitFor(() => expect(screen.getByTestId("file-view-text").textContent).toBe("old"));
    first.unmount();
    outcomeMock.mockResolvedValueOnce(ok("new"));
    render(<FileView file={mk({ updatedAt: 2 })} />);
    await waitFor(() => expect(screen.getByTestId("file-view-text").textContent).toBe("new"));
    expect(outcomeMock).toHaveBeenCalledTimes(2);
    expect(fileBytesKept().files).toBe(1);
  });

  it("does not keep a read that failed: Try again reads again", async () => {
    outcomeMock.mockResolvedValueOnce({ kind: "forbidden", status: 403, url: "u" });
    render(<FileView file={mk({})} />);
    await screen.findByText(/not allowed to read/);
    expect(fileBytesKept().files).toBe(0);
    outcomeMock.mockResolvedValueOnce(ok("fine"));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await screen.findByTestId("file-view-text");
    expect(outcomeMock).toHaveBeenCalledTimes(2);
  });

  it("serves a Word file from the kept bytes too, with no second read", async () => {
    outcomeMock.mockResolvedValue(ok("PK"));
    const file = mk({ name: "w.docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const first = render(<FileView file={file} />);
    await screen.findByTestId("sealed-frame");
    first.unmount();
    render(<FileView file={file} />);
    await screen.findByTestId("sealed-frame");
    expect(outcomeMock).toHaveBeenCalledTimes(1);
  });

  it("reads the file's own bytes: a changed file never shows the kept text of the old one", async () => {
    outcomeMock.mockResolvedValueOnce(ok("one"));
    const first = render(<FileView file={mk({ id: "g1" })} />);
    await screen.findByTestId("file-view-text");
    first.unmount();
    outcomeMock.mockResolvedValueOnce(ok("two"));
    render(<FileView file={mk({ id: "g2" })} />);
    await waitFor(() => expect(screen.getByTestId("file-view-text").textContent).toBe("two"));
  });
});

describe("the 50 MB limit holds with no Content-Length", () => {
  it("shows the too-big line, with Download and no Try again, when the read passed the limit", async () => {
    // The door stops reading at the limit and answers "too large" (tested in files.b7stream.test.ts); the card listed the file smaller.
    outcomeMock.mockResolvedValue({ kind: "failed", status: 200, url: "u", detail: "too large" });
    render(<FileView file={mk({ byteSize: 100 })} />);
    await screen.findByText("This file is too big to show here.");
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

// ---------- Part C: what the usability check found ----------

const FRAME_FILES = {
  pdf: { name: "d.pdf", mediaType: "application/pdf", bytes: "%PDF-1.7" },
  word: { name: "w.docx", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", bytes: "PK" },
  excel: { name: "x.xlsx", mediaType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: "PK" },
  powerpoint: { name: "p.pptx", mediaType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", bytes: "PK" },
  markdown: { name: "n.md", mediaType: "text/markdown", bytes: "# Title\n\nsome words" },
} as const;

/** A document whose frame has said it is shown, with the frame's postMessage watched. */
async function shownFrame(kind: keyof typeof FRAME_FILES, state: Record<string, number | string | boolean>) {
  const f = FRAME_FILES[kind];
  outcomeMock.mockResolvedValue(ok(f.bytes));
  render(<FileView file={mk({ name: f.name, mediaType: f.mediaType })} />);
  const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
  await act(async () => {});
  const post = vi.spyOn(frame.contentWindow!, "postMessage");
  fromFrame(frame, { type: "shown", state });
  const cmds = () => post.mock.calls.map((c) => c[0] as { type: string; name: string; value?: unknown }).filter((m) => m.type === "cmd");
  return { frame, cmds, say: (st: Record<string, number | string | boolean>) => fromFrame(frame, { type: "state", state: st }) };
}

describe("the page box", () => {
  it("sits between Previous and Next on a PDF, with the place in its title and aria-label", async () => {
    await shownFrame("pdf", { page: 40, pages: 352, scale: 1 });
    const box = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(box.getAttribute("aria-label")).toBe("Page 40 of 352");
    expect(box.getAttribute("title")).toBe("Page 40 of 352");
    expect(box.value).toBe("40");
    const bar = screen.getByTestId("file-view-toolbar");
    const order = [...bar.children].map((c) => c.getAttribute("data-testid") ?? c.getAttribute("aria-label"));
    expect(order.slice(0, 3)).toEqual(["Previous page", "file-view-page-box", "Next page"]);
  });

  it("is a number field wide enough for four digits", async () => {
    await shownFrame("pdf", { page: 1, pages: 1234, scale: 1 });
    const box = screen.getByRole("spinbutton");
    expect(box.getAttribute("type")).toBe("number");
    expect(box.getAttribute("max")).toBe("1234");
    expect(box.className).toContain("w-[4.5rem]");
  });

  it("goes to the number typed when Enter is pressed", async () => {
    const { cmds } = await shownFrame("pdf", { page: 3, pages: 352, scale: 1 });
    const box = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "40" } });
    expect(cmds()).toEqual([]);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(cmds()).toContainEqual({ type: "cmd", name: "page", value: 40 });
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("40");
  });

  it("keeps a number past the end or before the start inside the file, and ignores what is not a number", async () => {
    const { cmds } = await shownFrame("pdf", { page: 3, pages: 12, scale: 1 });
    const box = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "999" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.change(box, { target: { value: "0" } });
    fireEvent.keyDown(box, { key: "Enter" });
    fireEvent.change(box, { target: { value: "" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(cmds().map((c) => c.value)).toEqual([12, 1]);
  });

  it("takes back what was typed on Esc, and leaves Full window alone while something is typed", async () => {
    const { cmds } = await shownFrame("pdf", { page: 3, pages: 12, scale: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    const box = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.change(box, { target: { value: "7" } });
    fireEvent.keyDown(box, { key: "Escape" });
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("3");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(cmds()).toEqual([]);
  });

  it("is on Word and, as Slide, on PowerPoint; Excel stays on its sheets with no page box", async () => {
    await shownFrame("word", { page: 2, pages: 21, scale: 1 });
    expect(screen.getByRole("spinbutton").getAttribute("aria-label")).toBe("Page 2 of 21");
    cleanup();
    await shownFrame("powerpoint", { slide: 20, slides: 23, scale: 1 });
    expect(screen.getByRole("spinbutton").getAttribute("aria-label")).toBe("Slide 20 of 23");
    cleanup();
    await shownFrame("excel", { sheet: 1, sheets: 18, sheetName: "A", scale: 1 });
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByRole("button", { name: "Next sheet" })).toBeTruthy();
  });

  it("slide box sends the slide command", async () => {
    const { cmds } = await shownFrame("powerpoint", { slide: 1, slides: 23, scale: 1 });
    const box = screen.getByRole("spinbutton");
    fireEvent.change(box, { target: { value: "20" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(cmds()).toContainEqual({ type: "cmd", name: "slide", value: 20 });
  });
});

describe("fast clicks are never lost", () => {
  it("39 quick clicks on Next page land on page 40, though the frame has said nothing in between", async () => {
    const { cmds } = await shownFrame("pdf", { page: 1, pages: 352, scale: 1 });
    const next = screen.getByRole("button", { name: "Next page" });
    for (let i = 0; i < 39; i++) fireEvent.click(next);
    const pages = cmds().filter((c) => c.name === "page").map((c) => c.value);
    expect(pages.length).toBe(39);
    expect(pages[38]).toBe(40);
    expect(pages).toEqual(Array.from({ length: 39 }, (_, i) => i + 2));
    expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("40");
    expect(screen.getByRole("button", { name: "Next page" }).getAttribute("title")).toBe("Page 40 of 352");
  });

  it("still counts from the page asked for when the frame reports an older page late", async () => {
    const { cmds, say } = await shownFrame("powerpoint", { slide: 1, slides: 23, scale: 1 });
    const next = screen.getByRole("button", { name: "Next slide" });
    for (let i = 0; i < 5; i++) fireEvent.click(next);
    say({ slide: 3, slides: 23, scale: 1 });
    fireEvent.click(next);
    expect(cmds().map((c) => c.value)).toEqual([2, 3, 4, 5, 6, 7]);
  });

  it("Previous counts from the page asked for too, and the frame arriving settles it", async () => {
    const { cmds, say } = await shownFrame("pdf", { page: 10, pages: 50, scale: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(cmds().map((c) => c.value)).toEqual([11, 10, 9]);
    say({ page: 9, pages: 50, scale: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Previous page" }));
    expect(cmds().map((c) => c.value)).toEqual([11, 10, 9, 8]);
  });

  it("goes by the frame's own page once the person has moved it by hand (the asked page does not outlive its time)", async () => {
    const { cmds, say } = await shownFrame("pdf", { page: 1, pages: 50, scale: 1 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      expect(cmds().map((c) => c.value)).toEqual([2]);
      act(() => void vi.advanceTimersByTime(2500));
      say({ page: 30, pages: 50, scale: 1 });
      fireEvent.click(screen.getByRole("button", { name: "Next page" }));
      expect(cmds().map((c) => c.value)).toEqual([2, 31]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("Find for text and Markdown", () => {
  const textFile = () => mk({});
  const openFind = () => {
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    return screen.getByLabelText("Find in the file") as HTMLInputElement;
  };

  it("a text file has the same Find button and box as a PDF, in the same row", async () => {
    outcomeMock.mockResolvedValue(ok("alpha beta"));
    render(<FileView file={textFile()} />);
    await screen.findByTestId("file-view-text");
    const input = openFind();
    expect(input.closest('[data-testid="file-view-toolbar"]')).not.toBeNull();
    expect(input.getAttribute("title")).toBe("Find in the file");
  });

  it("marks every match in the text, case-insensitively, keeps the text itself, and says where it is in the box's title", async () => {
    const text = "alpha beta ALPHA gamma Alpha\nlast line";
    outcomeMock.mockResolvedValue(ok(text));
    const { container } = render(<FileView file={textFile()} />);
    await screen.findByTestId("file-view-text");
    const input = openFind();
    fireEvent.change(input, { target: { value: "alpha" } });
    await waitFor(() => expect(container.querySelectorAll("pre mark").length).toBe(3));
    expect(container.querySelector("pre")!.textContent).toBe(text);
    expect(input.getAttribute("title")).toBe("1 of 3");
    expect([...container.querySelectorAll("pre mark")].map((m) => m.textContent)).toEqual(["alpha", "ALPHA", "Alpha"]);
    expect(container.querySelectorAll('pre mark[data-current="true"]').length).toBe(1);
    expect(container.querySelector('pre mark[data-current="true"]')).toBe(container.querySelectorAll("pre mark")[0]);
  });

  it("Enter goes to the next match, Shift+Enter to the previous, and both go round", async () => {
    outcomeMock.mockResolvedValue(ok("a1 a2 a3"));
    const { container } = render(<FileView file={textFile()} />);
    await screen.findByTestId("file-view-text");
    const input = openFind();
    fireEvent.change(input, { target: { value: "a" } });
    await waitFor(() => expect(input.getAttribute("title")).toBe("1 of 3"));
    const current = () => container.querySelector('pre mark[data-current="true"]')!.nextSibling?.textContent;
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.getAttribute("title")).toBe("2 of 3");
    expect(current()).toBe("2 ");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.getAttribute("title")).toBe("1 of 3");
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(input.getAttribute("title")).toBe("3 of 3");
  });

  it("Enter before the wait is over searches at once", async () => {
    outcomeMock.mockResolvedValue(ok("one two one"));
    const { container } = render(<FileView file={textFile()} />);
    await screen.findByTestId("file-view-text");
    const input = openFind();
    fireEvent.change(input, { target: { value: "one" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(container.querySelectorAll("pre mark").length).toBe(2));
    expect(input.getAttribute("title")).toBe("1 of 2");
  });

  it("says there are no matches, and Esc closes Find and takes the marks away", async () => {
    outcomeMock.mockResolvedValue(ok("hello hello"));
    const { container } = render(<FileView file={textFile()} />);
    await screen.findByTestId("file-view-text");
    const input = openFind();
    fireEvent.change(input, { target: { value: "zzz" } });
    await waitFor(() => expect(input.getAttribute("title")).toBe("No matches"));
    expect(container.querySelectorAll("pre mark").length).toBe(0);
    fireEvent.change(input, { target: { value: "hello" } });
    await waitFor(() => expect(container.querySelectorAll("pre mark").length).toBe(2));
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByLabelText("Find in the file")).toBeNull();
    expect(container.querySelectorAll("pre mark").length).toBe(0);
    expect(container.querySelector("pre")!.textContent).toBe("hello hello");
  });

  it("does not treat what is typed as a pattern, and never makes markup out of the text", async () => {
    const text = "a.b a+b <b>x</b> (a)";
    outcomeMock.mockResolvedValue(ok(text));
    const { container } = render(<FileView file={textFile()} />);
    await screen.findByTestId("file-view-text");
    const input = openFind();
    fireEvent.change(input, { target: { value: "a.b" } });
    await waitFor(() => expect(container.querySelectorAll("pre mark").length).toBe(1));
    fireEvent.change(input, { target: { value: "<b>" } });
    await waitFor(() => expect(container.querySelector("pre mark")?.textContent).toBe("<b>"));
    expect(container.querySelector("pre b")).toBeNull();
    expect(container.querySelector("pre")!.textContent).toBe(text);
  });

  it("a Markdown note gets Find when its frame shows it, asks the frame, and shows the frame's count", async () => {
    const { frame, cmds, say } = await shownFrame("markdown", {});
    const input = openFind();
    fireEvent.change(input, { target: { value: "words" } });
    await waitFor(() => expect(cmds()).toContainEqual({ type: "cmd", name: "find", value: "words" }));
    say({ matches: 4, match: 1 });
    expect(input.getAttribute("title")).toBe("1 of 4");
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(cmds()).toContainEqual({ type: "cmd", name: "findNext", value: undefined });
    expect(cmds()).toContainEqual({ type: "cmd", name: "findPrev", value: undefined });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(cmds()).toContainEqual({ type: "cmd", name: "findClose", value: undefined });
    fromFrame(frame, { type: "wantFind" });
    expect(screen.getByLabelText("Find in the file")).toBeTruthy();
  });

  it("a Markdown note has no Find before its first slice is on screen", async () => {
    outcomeMock.mockResolvedValue(ok("# x"));
    render(<FileView file={mk({ name: "n.md", mediaType: "text/markdown" })} />);
    await screen.findByTestId("sealed-frame");
    expect(screen.queryByRole("button", { name: "Find" })).toBeNull();
  });
});

describe("pictures", () => {
  async function shownPicture() {
    outcomeMock.mockResolvedValue(ok(REAL.png, "image/png"));
    render(<FileView file={mk({ name: "p.png", mediaType: "image/png" })} />);
    const img = await screen.findByRole("img");
    Object.defineProperty(img, "naturalWidth", { value: 2000, configurable: true });
    fireEvent.load(img);
    await waitFor(() => expect((screen.getByRole("button", { name: "Zoom in" }) as HTMLButtonElement).disabled).toBe(false));
    return img;
  }

  it("names the zoom level in the zoom buttons' titles", async () => {
    vi.spyOn(HTMLImageElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 600 } as DOMRect);
    await shownPicture();
    await waitFor(() => expect(screen.getByRole("button", { name: "Zoom in" }).getAttribute("title")).toBe("Zoom in (30 %)"));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Zoom in" }).getAttribute("title")).toBe("Zoom in (50 %)"));
    expect(screen.getByRole("button", { name: "Zoom out" }).getAttribute("title")).toBe("Zoom out (50 %)");
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Zoom in" }).getAttribute("title")).toBe("Zoom in (100 %)"));
    vi.restoreAllMocks();
  });

  /** A pointer event with a position (jsdom has no PointerEvent, and React reads these two fields). */
  const pointer = (type: string, x: number, y: number) => new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });

  it("moves a picture that is zoomed past the box when it is dragged, and a drag does not toggle the zoom", async () => {
    const img = await shownPicture();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(img.getAttribute("data-size")).toBe("actual"));
    const box = screen.getByTestId("file-view-image");
    expect(box.className).toContain("overflow-auto");
    expect(box.className).toContain("touch-none");
    Object.defineProperty(box, "scrollLeft", { value: 100, writable: true, configurable: true });
    Object.defineProperty(box, "scrollTop", { value: 50, writable: true, configurable: true });
    fireEvent(img, pointer("pointerdown", 200, 200));
    fireEvent(img, pointer("pointermove", 150, 180));
    expect(box.scrollLeft).toBe(150);
    expect(box.scrollTop).toBe(70);
    fireEvent(img, pointer("pointerup", 150, 180));
    fireEvent.click(img);
    expect(img.getAttribute("data-size")).toBe("actual");
  });

  it("a plain click, with no drag, still toggles between fit and the picture's own size", async () => {
    const img = await shownPicture();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(img.getAttribute("data-size")).toBe("actual"));
    fireEvent(img, pointer("pointerdown", 200, 200));
    fireEvent(img, pointer("pointerup", 201, 200));
    fireEvent.click(img);
    expect(img.getAttribute("data-size")).toBe("fit");
  });

  it("does not move a picture that is in fit", async () => {
    const img = await shownPicture();
    const box = screen.getByTestId("file-view-image");
    Object.defineProperty(box, "scrollLeft", { value: 0, writable: true, configurable: true });
    fireEvent(img, pointer("pointerdown", 200, 200));
    fireEvent(img, pointer("pointermove", 100, 200));
    expect(box.scrollLeft).toBe(0);
  });
});
