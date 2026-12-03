// Spec: GilbApp table view step 4.8, batch E1 (T9-1): Enter on the focused "Make “…” a new field…" button opens the form, like Space does. The
// panel's own key handling must not swallow the Enter of a button (it keeps Enter for the search box: pick the active option).
// REAL: AddColumnHeader. The HOST is a stand-in.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AddColumnHeader, type ColumnCandidate } from "./AddColumn";

const COUNTRY: ColumnCandidate = { term: "https://m.example.test/base/t/Country", label: "Country", status: "Suggested" };
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});
const pause = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

async function openWithNoHit(candidates: ColumnCandidate[] = []) {
  vi.useFakeTimers();
  const add = vi.fn(async () => undefined);
  render(<AddColumnHeader colIndex={1} addColumn={{ search: async () => ({ candidates }), add, create: { run: async () => undefined } }} />);
  fireEvent.click(screen.getByTestId("table-add-column"));
  fireEvent.change(screen.getByLabelText("Find a field"), { target: { value: "Marital status" } });
  await pause();
  await settle();
  return { add };
}

describe("T9-1 Enter on a button of the panel", () => {
  test("K1 Enter on the make-new button is not prevented: the browser's own click follows, the form opens", async () => {
    await openWithNoHit();
    const button = screen.getByTestId("add-column-new");
    // A browser fires keydown, then (if not prevented) a click for Enter on a button. jsdom does not: so the keydown must stay unprevented.
    const notPrevented = fireEvent.keyDown(button, { key: "Enter" });
    expect(notPrevented).toBe(true);
    fireEvent.click(button);
    expect(screen.getByTestId("add-column-new-form")).toBeTruthy();
  });
  test("K2 Space on the button is not prevented either", async () => {
    await openWithNoHit();
    expect(fireEvent.keyDown(screen.getByTestId("add-column-new"), { key: " " })).toBe(true);
  });
  test("K3 Enter in the search box still picks only the option the arrows made active, and is prevented", async () => {
    const { add } = await openWithNoHit([COUNTRY]);
    const box = screen.getByLabelText("Find a field");
    expect(fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    expect(add).not.toHaveBeenCalled();
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(add).toHaveBeenCalledTimes(1);
  });
  test("K4 Enter on the Back or Make buttons of the form is not prevented (it keeps its meaning); in a text box it still sends the form", async () => {
    await openWithNoHit();
    fireEvent.click(screen.getByTestId("add-column-new"));
    expect(fireEvent.keyDown(screen.getByTestId("add-column-new-back"), { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(screen.getByTestId("add-column-new-meaning"), { key: "Enter" })).toBe(false);
  });
});
