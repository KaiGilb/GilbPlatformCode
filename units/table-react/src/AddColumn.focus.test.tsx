// Spec: GilbApp table view step 4.7, batch D1 (T46-15): a make or a pick that ends moves the focus to the name box, the search box or the
// "+" button ONLY when the focus is on the page body, in the panel or on the "+" button. Never out of another focused element (a dialog,
// the chat, a cell). REAL: AddColumnHeader. The HOST is a stand-in whose run and add are held by the test.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AddColumnHeader, type ColumnCandidate } from "./AddColumn";

const COUNTRY: ColumnCandidate = { term: "https://m.example.test/base/t/Country", label: "Country", status: "Suggested" };
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

type Held = { resolve: () => void; reject: (e: Error) => void };
const held = (): Held & { promise: Promise<void> } => {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const pause = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const plus = () => screen.getByTestId("table-add-column");
const nameIn = () => screen.getByTestId("add-column-new-name") as HTMLInputElement;
const finder = () => screen.getByLabelText("Find a field") as HTMLInputElement;

/** An element outside the panel that takes the focus: a dialog's button, the chat's box, a cell. */
function elsewhere(): HTMLElement {
  const b = document.createElement("button");
  b.textContent = "elsewhere";
  document.body.appendChild(b);
  b.focus();
  return b;
}

async function startMake() {
  vi.useFakeTimers();
  const run = held();
  render(<AddColumnHeader colIndex={1} addColumn={{ search: async () => ({ candidates: [] }), add: async () => undefined, create: { run: () => run.promise } }} />);
  fireEvent.click(plus());
  fireEvent.change(finder(), { target: { value: "Marital status" } });
  await pause();
  await settle();
  fireEvent.click(screen.getByTestId("add-column-new"));
  fireEvent.change(screen.getByTestId("add-column-new-meaning"), { target: { value: "Single or married" } });
  fireEvent.click(screen.getByTestId("add-column-new-submit"));
  return run;
}
async function startPick() {
  vi.useFakeTimers();
  const add = held();
  render(<AddColumnHeader colIndex={1} addColumn={{ search: async () => ({ candidates: [COUNTRY] }), add: () => add.promise }} />);
  fireEvent.click(plus());
  fireEvent.change(finder(), { target: { value: "Coun" } });
  await pause();
  await settle();
  fireEvent.keyDown(finder(), { key: "ArrowDown" });
  fireEvent.keyDown(finder(), { key: "Enter" });
  return add;
}
/** The focus on the page body (a click on empty page): focus a throwaway button and remove it (blur() is a no-op on a disabled box in jsdom). */
const body = () => {
  const t = elsewhere();
  t.remove();
};

describe("table-react 0.10.0: focus moves after a make or a pick only from the page, the panel or the plus button (T46-15)", () => {
  test("F1 a failed make leaves the focus in another focused element", async () => {
    const run = await startMake();
    const other = elsewhere();
    await act(async () => { run.reject(new Error("Quota reached")); });
    expect(screen.getByTestId("add-column-new-error").textContent).toBe("Quota reached");
    expect(document.activeElement).toBe(other);
  });

  test("F2 a failed make with the focus on the page body puts it on the name box", async () => {
    const run = await startMake();
    body();
    expect(document.activeElement).toBe(document.body);
    await act(async () => { run.reject(new Error("No")); });
    expect(document.activeElement).toBe(nameIn());
  });

  test("F3 a failed make with the focus on the plus button puts it on the name box", async () => {
    const run = await startMake();
    plus().focus();
    await act(async () => { run.reject(new Error("No")); });
    expect(document.activeElement).toBe(nameIn());
  });

  test("F3b a failed make with the focus in the panel (on its Back button) puts it on the name box", async () => {
    const run = await startMake();
    (screen.getByTestId("add-column-new-back") as HTMLElement).focus();
    await act(async () => { run.reject(new Error("No")); });
    expect(document.activeElement).toBe(nameIn());
  });

  test("F4 a make that succeeds leaves the focus in another focused element, and closes the panel", async () => {
    const run = await startMake();
    const other = elsewhere();
    await act(async () => { run.resolve(); });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  test("F5 a make that succeeds with the focus on the page body, the panel or the plus button puts the focus on the plus button", async () => {
    const run = await startMake();
    body();
    await act(async () => { run.resolve(); });
    expect(document.activeElement).toBe(plus());
    cleanup();
    const run2 = await startMake();
    (screen.getByTestId("add-column-new-back") as HTMLElement).focus();
    await act(async () => { run2.resolve(); });
    expect(document.activeElement).toBe(plus());
  });

  test("F6 a pick that succeeds leaves the focus in another focused element, and closes the panel", async () => {
    const add = await startPick();
    const other = elsewhere();
    await act(async () => { add.resolve(); });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(document.activeElement).toBe(other);
  });

  test("F7 a pick that succeeds with the focus in the panel puts the focus on the plus button", async () => {
    const add = await startPick();
    finder().focus();
    await act(async () => { add.resolve(); });
    expect(document.activeElement).toBe(plus());
  });

  test("F8 a pick that fails leaves the focus in another focused element; in the panel or on the body it goes to the search box", async () => {
    const add = await startPick();
    const other = elsewhere();
    await act(async () => { add.reject(new Error("No")); });
    expect(screen.getByTestId("add-column-error").textContent).toContain("No");
    expect(document.activeElement).toBe(other);
    cleanup();
    const add2 = await startPick();
    body();
    await act(async () => { add2.reject(new Error("No")); });
    expect(document.activeElement).toBe(finder());
  });
});
