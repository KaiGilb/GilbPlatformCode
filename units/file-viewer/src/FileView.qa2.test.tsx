// Second round of checks. Criteria Whole (page and slide numbers say where the person is) and Unchanged
// (a read must not show anything but what the door returned).
// Wrong reading (several): "Find answers by the end of the wait, so Enter-at-once is the same"; "a tiny jitter of the hand is a drag"; "an empty PDF line and an empty box are the same"; "the page box shows the page last asked for, so it is right": when the frame never says it got there, the toolbar must go back
// to the page the frame reports once the asked page's time has passed, not stay on a page the person is not at.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { outcomeMock, render } from "../test/fakeHost";
import type { ViewFile } from "./host";

import { FileView } from "./FileView";
import { clearFileBytes } from "./fileBytesCache";
import { ASKED_PAGE_MS } from "./fileViewWords";
import { findInText, MAX_TEXT_MATCHES } from "./textFind";
import { REAL } from "../test/plainShapes.testkit";

const pdf = (): ViewFile => ({ id: "f1", entityUri: "https://v.example/base/e/f1", name: "d.pdf", mediaType: "application/pdf", byteSize: 100, updatedAt: 1, ended: false });
const fromFrame = (frame: HTMLIFrameElement, data: unknown) => act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));

beforeEach(() => {
  clearFileBytes();
  outcomeMock.mockReset();
});
afterEach(() => cleanup());

describe("the page box does not stay on a page the frame never reached", () => {
  it("goes back to the frame's own page when the asked page's time is over", async () => {
    outcomeMock.mockResolvedValue({ kind: "ok", blob: new Blob(["%PDF-1.7"]), url: "u" });
    render(<FileView file={pdf()} />);
    const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
    await act(async () => {});
    fromFrame(frame, { type: "shown", state: { page: 3, pages: 50, scale: 1 } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const box = screen.getByRole("spinbutton");
      fireEvent.change(box, { target: { value: "40" } });
      fireEvent.keyDown(box, { key: "Enter" });
      expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("40");
      act(() => void vi.advanceTimersByTime(ASKED_PAGE_MS + 100));
      // the frame never moved: it still says page 3
      expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("3");
      expect(screen.getByRole("button", { name: "Next page" }).getAttribute("title")).toBe("Page 3 of 50");
    } finally {
      vi.useRealTimers();
    }
  });
});

const text = (over: Partial<ViewFile> = {}): ViewFile => ({ ...pdf(), name: "a.txt", mediaType: "text/plain", ...over });
const ok = (data: BlobPart, type = "") => ({ kind: "ok", blob: new Blob([data], { type }), url: "u" });
const openFind = () => {
  fireEvent.click(screen.getByRole("button", { name: "Find" }));
  return screen.getByLabelText("Find in the file") as HTMLInputElement;
};

describe("Find in text", () => {
  it("stops at 10,000 matches, so a one-letter search in a huge text stays quick", () => {
    expect(findInText("e".repeat(MAX_TEXT_MATCHES * 2), "e").length).toBe(MAX_TEXT_MATCHES);
  });

  it("Enter in the wait searches NOW, not when the wait is over", async () => {
    outcomeMock.mockResolvedValue(ok("one two one"));
    const { container } = render(<FileView file={text()} />);
    await screen.findByTestId("file-view-text");
    const input = openFind();
    fireEvent.change(input, { target: { value: "one" } });
    fireEvent.keyDown(input, { key: "Enter" });
    // no waiting: the marks are there in the same tick
    expect(container.querySelectorAll("pre mark").length).toBe(2);
  });

  it("closing Find forgets the query: opening it again shows no marks from the old search", async () => {
    outcomeMock.mockResolvedValue(ok("hello hello"));
    const { container } = render(<FileView file={text()} />);
    await screen.findByTestId("file-view-text");
    let input = openFind();
    fireEvent.change(input, { target: { value: "hello" } });
    await waitFor(() => expect(container.querySelectorAll("pre mark").length).toBe(2));
    fireEvent.keyDown(input, { key: "Escape" });
    input = openFind();
    expect(input.value).toBe("");
    expect(container.querySelectorAll("pre mark").length).toBe(0);
    expect(input.getAttribute("title")).toBe("Find in the file");
  });
});

describe("pictures", () => {
  const pointer = (type: string, x: number, y: number) => new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 });
  async function zoomedPicture() {
    outcomeMock.mockResolvedValue(ok(REAL.png, "image/png"));
    render(<FileView file={{ ...pdf(), name: "p.png", mediaType: "image/png" }} />);
    const img = await screen.findByRole("img");
    Object.defineProperty(img, "naturalWidth", { value: 2000, configurable: true });
    fireEvent.load(img);
    await waitFor(() => expect((screen.getByRole("button", { name: "Zoom in" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    await waitFor(() => expect(img.getAttribute("data-size")).toBe("actual"));
    return img;
  }

  it("a click with a one-pixel tremble of the hand is still a click (it toggles), not a drag", async () => {
    const img = await zoomedPicture();
    fireEvent(img, pointer("pointerdown", 200, 200));
    fireEvent(img, pointer("pointermove", 201, 200));
    fireEvent(img, pointer("pointerup", 201, 200));
    fireEvent.click(img);
    expect(img.getAttribute("data-size")).toBe("fit");
  });

  it("the browser's own drag of an image is stopped (the press is the person moving the picture)", async () => {
    const img = await zoomedPicture();
    // fireEvent returns false when the event's default was prevented
    expect(fireEvent.dragStart(img)).toBe(false);
  });
});

describe("an empty PDF", () => {
  it("is a line (with Download), not the viewer's box, so no viewer buttons show for nothing", () => {
    render(<FileView file={{ ...pdf(), byteSize: 0 }} />);
    expect(screen.getByTestId("file-view-line").textContent).toContain("This file is empty.");
    expect(screen.queryByTestId("file-view-box")).toBeNull();
  });
});
