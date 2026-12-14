// An SVG is shown by the sealed frame (resvg draws it in a Worker there); the browser's own SVG engine is never given the file.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { diskMock, outcomeMock, render } from "../test/fakeHost";
import type { ViewFile } from "./host";

import { FileView } from "./FileView";
import { clearFileBytes } from "./fileBytesCache";
import { PICTURE_TOO_BIG, SVG_FONT_NOTE, SVG_MAX_BYTES, SVG_NOTE } from "./fileViewWords";

const mk = (over: Partial<ViewFile> = {}): ViewFile => ({
  id: "f1",
  entityUri: "https://v.example/base/e/f1",
  name: "p.svg",
  mediaType: "image/svg+xml",
  byteSize: 100,
  updatedAt: 1,
  ended: false,
  ...over,
});
const PLAIN = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="9" height="9"/></svg>';
const ok = (data: BlobPart) => ({ kind: "ok", blob: new Blob([data], { type: "text/html" }), url: "u" });
const fromFrame = (frame: HTMLIFrameElement, data: unknown) =>
  act(() => void window.dispatchEvent(new MessageEvent("message", { data, source: frame.contentWindow })));
const openSvg = async (text: BlobPart = PLAIN, file: Partial<ViewFile> = {}) => {
  outcomeMock.mockResolvedValue(ok(text));
  const view = render(<FileView file={mk(file)} />);
  const frame = (await screen.findByTestId("sealed-frame")) as HTMLIFrameElement;
  await act(async () => {});
  return { ...view, frame };
};

let created: Blob[] = [];
beforeEach(() => {
  clearFileBytes();
  outcomeMock.mockReset();
  diskMock.mockReset();
  created = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: (b: Blob) => (created.push(b), "blob:t"), revokeObjectURL: () => undefined }));
});
afterEach(() => cleanup());

describe("an SVG file", () => {
  it.each([
    ["p.svg", "image/svg+xml"],
    ["P.SVG", ""],
    ["p.svg", "text/html"],
    ["picture", "image/svg+xml"],
  ])("goes to the sealed frame, never to an <img> (%s, %s)", async (name, mediaType) => {
    const { container } = await openSvg(PLAIN, { name, mediaType });
    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByTestId("file-view-image")).toBeNull();
    expect(created.filter((b) => b.type === "image/svg+xml")).toHaveLength(0);
    expect(screen.getByTestId("sealed-frame").getAttribute("sandbox")).toBe("allow-scripts");
  });

  it("gives the toolbar zoom in, zoom out, fit, Full window and Download once the picture is up, and no page box and no Find", async () => {
    const { frame } = await openSvg();
    expect(screen.queryByRole("button", { name: "Zoom in" })).toBeNull();
    fromFrame(frame, { type: "shown" });
    const post = vi.spyOn(frame.contentWindow!, "postMessage");
    for (const name of ["Zoom in", "Zoom out", "Fit to the box", "Full window", "Download"]) expect(screen.getByRole("button", { name })).toBeTruthy();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.queryByRole("button", { name: /Find/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: "Fit to the box" }));
    const cmds = post.mock.calls.map((c) => c[0] as { type: string; name: string; value?: number }).filter((m) => m.type === "cmd");
    expect(cmds.map((c) => [c.name, c.value])).toEqual([["zoom", 1], ["zoom", -1], ["fit", undefined]]);
  });

  it("keeps the same frame through Full window", async () => {
    const { frame } = await openSvg();
    fireEvent.click(screen.getByRole("button", { name: "Full window" }));
    expect(screen.getByTestId("sealed-frame")).toBe(frame);
  });

  it.each([
    ["foreignObject", '<svg><foreignObject width="1"/></svg>'],
    ["animate", '<svg><rect><animate attributeName="x"/></rect></svg>'],
    ["set", '<svg><rect><set attributeName="x" to="1"/></rect></svg>'],
    ["script", "<svg><script>x()</script></svg>"],
  ])("says some parts are not shown when the file holds %s, above the picture", async (_n, text) => {
    await openSvg(text);
    const line = screen.getByText(SVG_NOTE);
    expect(line.textContent).toBe("Some parts of this picture are not shown.");
    expect(line.getAttribute("role")).toBe("status");
    // Above the box that holds the picture.
    const box = screen.getByTestId("file-view-box");
    expect(line.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ["CSS rx from a class", '<svg><style>.a{rx:5px}</style><rect class="a"/></svg>', "CSS rx"],
    ["CSS in an @media block", "<svg><style>@media (min-width:1px){.a{fill:red}}</style><rect class='a'/></svg>", "CSS @media"],
    ["a character the font lacks", "<svg><text>日本</text></svg>", "characters the font lacks"],
  ])("says some parts are not shown for %s, and lists the reason in the hover title only", async (_n, text, reason) => {
    await openSvg(text);
    const line = screen.getByText(SVG_NOTE);
    expect(line.getAttribute("title")).toContain(reason);
    expect(line.textContent).toBe("Some parts of this picture are not shown.");
  });

  it("says some text is shown in another font for serif text, with the family in the hover title, and not the other line", async () => {
    await openSvg('<svg><text font-family="serif">a</text></svg>');
    const line = screen.getByText(SVG_FONT_NOTE);
    expect(line.textContent).toBe("Some text is shown in another font.");
    expect(line.getAttribute("title")).toBe("text in serif");
    expect(line.getAttribute("role")).toBe("status");
    expect(screen.queryByText(SVG_NOTE)).toBeNull();
  });

  it("shows one line only when both are so: 'not shown' wins", async () => {
    await openSvg('<svg><foreignObject/><text font-family="serif">a</text></svg>');
    expect(screen.getByText(SVG_NOTE).getAttribute("title")).toBe("foreignObject; text in serif");
    expect(screen.queryByText(SVG_FONT_NOTE)).toBeNull();
  });

  it("says nothing of the kind for a plain picture", async () => {
    await openSvg(PLAIN);
    expect(screen.queryByText(SVG_NOTE)).toBeNull();
    expect(screen.queryByText(SVG_FONT_NOTE)).toBeNull();
  });

  it("is not sent to the frame over 5 MB: the line says the picture is too big, with Download", async () => {
    outcomeMock.mockResolvedValue(ok(new Uint8Array(SVG_MAX_BYTES + 1)));
    render(<FileView file={mk({ byteSize: SVG_MAX_BYTES + 1 })} />);
    await screen.findByText(PICTURE_TOO_BIG);
    expect(screen.queryByTestId("sealed-frame")).toBeNull();
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
  });

  it("is sent at exactly 5 MB", async () => {
    await openSvg(new Uint8Array(SVG_MAX_BYTES), { byteSize: SVG_MAX_BYTES });
    expect(screen.queryByText(PICTURE_TOO_BIG)).toBeNull();
  });

  it("gives Download the original file from the vault, whatever was drawn", async () => {
    const { frame } = await openSvg('<svg><script>x()</script></svg>');
    fromFrame(frame, { type: "shown" });
    diskMock.mockResolvedValue({ kind: "ok" });
    fireEvent.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(() => expect(diskMock).toHaveBeenCalledWith(expect.objectContaining({ id: "f1", name: "p.svg", entityUri: "https://v.example/base/e/f1" })));
  });

  it("makes a UTF-16 file UTF-8 for the frame (the renderer reads UTF-8 only), and the note check reads the UTF-8", async () => {
    const { utf8Of } = await import("./useFileViewPhase");
    const text = '<svg width="3" height="3"><foreignObject/></svg>';
    const le = new Uint8Array([0xff, 0xfe, ...new Uint8Array(Uint16Array.from(Array.from(text, (c) => c.charCodeAt(0))).buffer)]);
    const be = new Uint8Array([0xfe, 0xff, ...Array.from(text).flatMap((c) => [0, c.charCodeAt(0)])]);
    expect(new TextDecoder().decode(utf8Of(le.buffer))).toBe(text);
    expect(new TextDecoder().decode(utf8Of(be.buffer))).toBe(text);
    const utf8 = new TextEncoder().encode(text).buffer;
    expect(utf8Of(utf8)).toBe(utf8);
    await openSvg(le);
    expect(screen.getByText(SVG_NOTE)).toBeTruthy();
  });

  it.each([
    ["slow", "This picture takes too long to draw here."],
    ["unreadable", "The app can't read this picture."],
    ["failed", "The app can't read this picture."],
    ["too-big", PICTURE_TOO_BIG],
  ])("shows its own line when the frame says %s, with Download and no Try again", async (code, words) => {
    const { frame } = await openSvg();
    fromFrame(frame, { type: "error", code });
    await screen.findByText(words);
    expect(screen.getByRole("button", { name: "Download" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByTestId("sealed-frame")).toBeNull();
  });
});
