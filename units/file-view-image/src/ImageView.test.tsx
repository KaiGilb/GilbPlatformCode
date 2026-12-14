import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import ImageView from "./ImageView";

const DECODE_LIMIT_MS = 20_000;
const DRAG_SLOP_PX = 4;

type Decode = () => Promise<void>;
let decode: Decode | undefined;

// jsdom 25 has no PointerEvent, so fireEvent.pointerDown would drop clientX and button: a MouseEvent stands in.
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}

beforeEach(() => {
  vi.stubGlobal("PointerEvent", TestPointerEvent);
  decode = () => new Promise<void>(() => {});
  // jsdom has neither function: define them as mocks for each test.
  Object.defineProperty(URL, "createObjectURL", { configurable: true, writable: true, value: vi.fn(() => "blob:https://example.test/pic-1") });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: vi.fn() });
  Object.defineProperty(HTMLImageElement.prototype, "decode", {
    configurable: true,
    get() {
      return decode;
    },
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (URL as { createObjectURL?: unknown }).createObjectURL;
  delete (URL as { revokeObjectURL?: unknown }).revokeObjectURL;
  delete (HTMLImageElement.prototype as { decode?: unknown }).decode;
});

const blob = () => new Blob(["x"], { type: "image/png" });

function setup(props: Partial<React.ComponentProps<typeof ImageView>> = {}) {
  decode = () => Promise.resolve();
  const onToggle = vi.fn();
  const onNatural = vi.fn();
  const onUndecodable = vi.fn();
  const view = render(
    <ImageView blob={blob()} alt="A cat" scale={null} onToggle={onToggle} onNatural={onNatural} onUndecodable={onUndecodable} {...props} />,
  );
  return { ...view, onToggle, onNatural, onUndecodable };
}

async function shown(props: Partial<React.ComponentProps<typeof ImageView>> = {}) {
  const r = setup(props);
  await screen.findByAltText("A cat");
  return r;
}

describe("ImageView", () => {
  it("renders an <img> with the blob: src and the alt, and nothing that runs", async () => {
    const { container } = await shown();
    const img = screen.getByAltText("A cat") as HTMLImageElement;
    expect(img.tagName).toBe("IMG");
    expect(img.getAttribute("src")).toBe("blob:https://example.test/pic-1");
    expect(container.querySelectorAll("object, iframe, embed, script, video, audio")).toHaveLength(0);
  });

  it("says Opening until the picture has decoded", () => {
    decode = () => new Promise<void>(() => {});
    render(<ImageView blob={blob()} alt="A cat" scale={null} onToggle={() => {}} onNatural={() => {}} onUndecodable={() => {}} />);
    expect(screen.getByRole("status").textContent).toBe("Opening…");
    expect(screen.queryByAltText("A cat")).toBeNull();
  });

  it("fits when scale is null: data-size fit and no width set", async () => {
    await shown({ scale: null });
    const img = screen.getByAltText("A cat") as HTMLImageElement;
    expect(img.getAttribute("data-size")).toBe("fit");
    expect(img.style.width).toBe("");
  });

  it("at a scale its width is the natural width times the scale", async () => {
    const { rerender, onNatural } = await shown({ scale: null });
    const img = screen.getByAltText("A cat") as HTMLImageElement;
    Object.defineProperty(img, "naturalWidth", { configurable: true, value: 200 });
    fireEvent.load(img);
    expect(onNatural).toHaveBeenCalledWith(200);
    rerender(<ImageView blob={blob()} alt="A cat" scale={1.5} onToggle={() => {}} onNatural={() => {}} onUndecodable={() => {}} />);
    const again = screen.getByAltText("A cat") as HTMLImageElement;
    expect(again.getAttribute("data-size")).toBe("actual");
    expect(again.style.width).toBe("300px");
    expect(again.style.maxWidth).toBe("none");
  });

  it("a press and release that moves less than the slop is a click: onToggle once", async () => {
    const { onToggle } = await shown({ scale: 2 });
    const img = screen.getByAltText("A cat");
    const box = screen.getByTestId("file-view-image");
    fireEvent.pointerDown(box, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 10 + DRAG_SLOP_PX - 1, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(box, { pointerId: 1 });
    fireEvent.click(img);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("a drag of more than the slop is not a click: onToggle is not called", async () => {
    const { onToggle } = await shown({ scale: 2 });
    const img = screen.getByAltText("A cat");
    const box = screen.getByTestId("file-view-image");
    fireEvent.pointerDown(box, { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 10 + DRAG_SLOP_PX + 1, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(box, { pointerId: 1 });
    fireEvent.click(img);
    expect(onToggle).not.toHaveBeenCalled();
  });

  it("a drag scrolls the box against the pointer", async () => {
    await shown({ scale: 2 });
    const box = screen.getByTestId("file-view-image");
    box.scrollLeft = 50;
    fireEvent.pointerDown(box, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 70, clientY: 100, pointerId: 1 });
    expect(box.scrollLeft).toBe(80);
  });

  it("in fit there is no drag: the pointer does not move the box", async () => {
    await shown({ scale: null });
    const box = screen.getByTestId("file-view-image");
    box.scrollLeft = 50;
    fireEvent.pointerDown(box, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 70, clientY: 100, pointerId: 1 });
    expect(box.scrollLeft).toBe(50);
  });

  it("an image that never decodes is given up on after 20 s, not before", () => {
    vi.useFakeTimers();
    decode = () => new Promise<void>(() => {});
    const onUndecodable = vi.fn();
    render(<ImageView blob={blob()} alt="A cat" scale={null} onToggle={() => {}} onNatural={() => {}} onUndecodable={onUndecodable} />);
    act(() => {
      vi.advanceTimersByTime(DECODE_LIMIT_MS - 1);
    });
    expect(onUndecodable).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onUndecodable).toHaveBeenCalledTimes(1);
  });

  it("a picture whose decode is refused reports failure at once", async () => {
    decode = () => Promise.reject(new Error("bad"));
    const onUndecodable = vi.fn();
    render(<ImageView blob={blob()} alt="A cat" scale={null} onToggle={() => {}} onNatural={() => {}} onUndecodable={onUndecodable} />);
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onUndecodable).toHaveBeenCalledTimes(1);
  });

  it("an <img> error reports failure", async () => {
    const { onUndecodable } = await shown();
    fireEvent.error(screen.getByAltText("A cat"));
    expect(onUndecodable).toHaveBeenCalledTimes(1);
  });

  it("revokes the blob: URL when it unmounts", async () => {
    const { unmount } = await shown();
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:https://example.test/pic-1");
  });
});
