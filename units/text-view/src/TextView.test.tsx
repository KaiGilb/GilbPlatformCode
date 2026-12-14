import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import TextView, { PIECE_CHARS, PIECE_LINES, PIECED_OVER_CHARS } from "./TextView";

afterEach(() => cleanup());

describe("TextView", () => {
  it("draws a small text whole, with no Show all", () => {
    const { container } = render(<TextView text={"a\nb\nc"} wrap />);
    expect(container.querySelector("pre")?.textContent).toBe("a\nb\nc");
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("draws a text over 2 MB in pieces of 2,000 lines until Show all", () => {
    const line = "x".repeat(99);
    const lines = Math.ceil(PIECED_OVER_CHARS / 100) + 10;
    const text = Array.from({ length: lines }, () => line).join("\n");
    const { container } = render(<TextView text={text} wrap={false} />);
    expect(container.querySelector("pre")!.textContent!.split("\n")).toHaveLength(PIECE_LINES);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(container.querySelector("pre")!.textContent).toBe(text);
    expect(screen.queryByRole("button", { name: "Show all" })).toBeNull();
  });

  it("draws one huge line in slices too, and the slices put together are the whole line", () => {
    const text = "y".repeat(PIECED_OVER_CHARS + 5000);
    const { container } = render(<TextView text={text} wrap />);
    expect(container.querySelector("pre")!.textContent).toHaveLength(PIECE_CHARS);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(container.querySelector("pre")!.textContent).toBe(text);
  });
});
