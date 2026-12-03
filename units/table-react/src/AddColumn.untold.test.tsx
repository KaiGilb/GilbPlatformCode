// Spec: GilbApp table view step 4.5, round 7, T7-3: while a make runs the panel stays for a click elsewhere on the page (the person must be free
// to use the chat), Escape only closes it when it is the panel's or the page's own, and a failure after the panel closed is handed to the host.
// REAL: AddColumnHeader. The HOST is a stand-in: search, add, create.run and create.onUntold are functions of this test.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AddColumnHeader, type AddColumnCreate, type AddColumnHost } from "./AddColumn";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Deferred = { promise: Promise<void>; resolve: () => void; reject: (e: unknown) => void };
function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface S {
  waits: Deferred[];
  told: string[];
  view: ReturnType<typeof render>;
}
async function toForm(opts: { onUntold?: boolean } = { onUntold: true }): Promise<S> {
  vi.useFakeTimers();
  const s = { waits: [] as Deferred[], told: [] as string[] } as S;
  const create: AddColumnCreate = {
    run: () => {
      const d = deferred();
      s.waits.push(d);
      return d.promise;
    },
    ...(opts.onUntold === false ? {} : { onUntold: (m: string) => void s.told.push(m) }),
  };
  const host: AddColumnHost = { search: async () => ({ candidates: [] }), add: async () => undefined, create };
  s.view = render(<AddColumnHeader addColumn={host} colIndex={1} />);
  fireEvent.click(screen.getByTestId("table-add-column"));
  fireEvent.change(screen.getByLabelText("Find a field"), { target: { value: "Marital status" } });
  await act(async () => { await vi.advanceTimersByTimeAsync(250); });
  await act(async () => { await Promise.resolve(); });
  fireEvent.click(screen.getByTestId("add-column-new"));
  return s;
}
const fillAndMake = () => {
  fireEvent.change(screen.getByTestId("add-column-new-name"), { target: { value: "Civil status" } });
  fireEvent.change(screen.getByTestId("add-column-new-meaning"), { target: { value: "Single or married" } });
  fireEvent.click(screen.getByTestId("add-column-new-submit"));
};
const panel = () => screen.queryByTestId("add-column-panel");
/** A control elsewhere on the page, like the chat's message box. */
function outsider(): HTMLTextAreaElement {
  const t = document.createElement("textarea");
  t.setAttribute("aria-label", "Message");
  document.body.appendChild(t);
  return t;
}
const clickOutside = (el: Element = document.body) => fireEvent.mouseDown(el);

describe("table-react: a make that runs keeps its panel (T7-3)", () => {
  test("U1 a click outside while a make runs does not close the panel; the run's end still does", async () => {
    const s = await toForm();
    fillAndMake();
    expect(screen.getByTestId("add-column-new-working")).toBeTruthy();
    clickOutside();
    clickOutside(outsider());
    expect(panel()).not.toBeNull();
    expect(screen.getByTestId("add-column-new-working")).toBeTruthy();
    await act(async () => { s.waits[0]?.resolve(); });
    expect(panel()).toBeNull();
    expect(s.told).toEqual([]);
  });

  test("U2 before the run (search, form) a click outside closes as before; after a failed run it closes too", async () => {
    const s = await toForm();
    clickOutside();
    expect(panel()).toBeNull();
    cleanup();
    const s2 = await toForm();
    fillAndMake();
    await act(async () => { s2.waits[0]?.reject(new Error("refused")); });
    expect(screen.getByTestId("add-column-new-error").textContent).toBe("refused");
    clickOutside(outsider());
    expect(panel()).toBeNull();
    expect(s.told).toEqual([]);
    expect(s2.told).toEqual([]);
  });

  test("U2b a click inside the panel or on the plus keeps working during a run (plus closes it)", async () => {
    await toForm();
    fillAndMake();
    clickOutside(screen.getByTestId("add-column-panel"));
    expect(panel()).not.toBeNull();
    fireEvent.click(screen.getByTestId("table-add-column"));
    expect(panel()).toBeNull();
  });

  test("U3 Escape in the panel, on the page body, and on the plus close it during a run", async () => {
    for (const how of ["panel", "body", "plus"] as const) {
      await toForm();
      fillAndMake();
      if (how === "panel") fireEvent.keyDown(screen.getByTestId("add-column-panel"), { key: "Escape" });
      else if (how === "body") fireEvent.keyDown(document.body, { key: "Escape" });
      else fireEvent.keyDown(screen.getByTestId("table-add-column"), { key: "Escape" });
      expect(panel()).toBeNull();
      cleanup();
    }
  });

  test("U3b Escape in another focused element (the chat's message box, a dialog) during a run does not close the panel", async () => {
    const s = await toForm();
    fillAndMake();
    const box = outsider();
    box.focus();
    fireEvent.keyDown(box, { key: "Escape" });
    const dlg = document.createElement("div");
    dlg.setAttribute("role", "dialog");
    dlg.tabIndex = 0;
    document.body.appendChild(dlg);
    fireEvent.keyDown(dlg, { key: "Escape" });
    expect(panel()).not.toBeNull();
    await act(async () => { s.waits[0]?.resolve(); });
    expect(panel()).toBeNull();
  });

  test("U3c Escape in another element while NOT running closes as before (the page-wide Escape of 0.8.3)", async () => {
    await toForm();
    fireEvent.keyDown(outsider(), { key: "Escape" });
    expect(panel()).toBeNull();
  });
});

describe("table-react: a failure after the panel closed is handed to the host (T7-3)", () => {
  test("U4 Escape during the run, then the run rejects: onUntold once with the message", async () => {
    const s = await toForm();
    fillAndMake();
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(s.told).toEqual([]);
    await act(async () => { s.waits[0]?.reject(new Error("Agent.Concept did not answer")); });
    expect(s.told).toEqual(["Agent.Concept did not answer"]);
    expect(panel()).toBeNull();
  });

  test("U4b a rejection without words says the fallback sentence", async () => {
    const s = await toForm();
    fillAndMake();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await act(async () => { s.waits[0]?.reject("nope"); });
    expect(s.told).toEqual(["The field could not be made."]);
  });

  test("U4c a rejection while the panel is open is shown in the panel and is NOT told", async () => {
    const s = await toForm();
    fillAndMake();
    await act(async () => { s.waits[0]?.reject(new Error("refused")); });
    expect(screen.getByTestId("add-column-new-error").textContent).toBe("refused");
    expect(s.told).toEqual([]);
  });

  test("U4d a success after the panel closed is not told", async () => {
    const s = await toForm();
    fillAndMake();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await act(async () => { s.waits[0]?.resolve(); });
    expect(s.told).toEqual([]);
  });

  test("U4e the component unmounted before the failure: told once", async () => {
    const s = await toForm();
    fillAndMake();
    s.view.unmount();
    await act(async () => { s.waits[0]?.reject(new Error("late")); });
    expect(s.told).toEqual(["late"]);
  });

  test("U4f two makes, each failing after its panel closed: each told once, in order; the second form is not touched by the first", async () => {
    const s = await toForm();
    fillAndMake();
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByTestId("table-add-column"));
    fireEvent.change(screen.getByLabelText("Find a field"), { target: { value: "Phone number" } });
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    await act(async () => { await Promise.resolve(); });
    fireEvent.click(screen.getByTestId("add-column-new"));
    fillAndMake();
    expect(s.waits).toHaveLength(2);
    await act(async () => { s.waits[0]?.reject(new Error("first")); });
    expect(s.told).toEqual(["first"]);
    expect(screen.getByTestId("add-column-new-working")).toBeTruthy();
    await act(async () => { s.waits[1]?.reject(new Error("second")); });
    expect(s.told).toEqual(["first"]);
    expect(screen.getByTestId("add-column-new-error").textContent).toBe("second");
  });

  test("U4g without onUntold, a failure after the panel closed does nothing (as in 0.9.1)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = await toForm({ onUntold: false });
    fillAndMake();
    fireEvent.keyDown(document.body, { key: "Escape" });
    await act(async () => { s.waits[0]?.reject(new Error("late")); });
    expect(panel()).toBeNull();
    expect(err).not.toHaveBeenCalled();
  });
});
