// Spec: GilbApp table view step 4.1, batch B: `TableEditing.newRow`, a blank row under the last row whose Name cell the person types
// into to add a record. REAL: `RecordTable` with `editing`. The HOST is a stand-in: `create` is a function of this test (a deferred
// promise), and it makes no claim about what a vault allows. jsdom lays nothing out: the blank row's place under the virtualised rows
// is proved by it being in the document with no scrolling.
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, act } from "@testing-library/react";
import type { BaseRecord } from "@kaigilb/gilbplatformcode-base-record";
import { buildTable } from "@kaigilb/gilbplatformcode-table-core";
import { fieldsOfType, type FieldDeclarations } from "@kaigilb/gilbplatformcode-type-fields";
import { RecordTable, type TableEditing } from "./RecordTable";
import { blankRowName } from "./blankName";

const MASTER = "https://ontology.platform.example.test";
const VAULT = "https://vault.example.test";
const TYPE = `${MASTER}/base/t/GarmentStockLine`;
const declarations: FieldDeclarations = {
  origin: MASTER,
  fieldTerms: [
    {
      "@id": `${MASTER}/base/t/AltText`,
      "a:predicateAttribute": "a:altText",
      "a:label": "stock note",
      "a:encoding": "inline-literal:text",
      "a:cardinality": "single",
      "a:fieldOf": { "@id": TYPE },
    },
  ],
  requiredTerms: [],
  complete: true,
  incompleteAt: [],
};
const fields = fieldsOfType(declarations, "GarmentStockLine");
const record = (id: string, name: string): BaseRecord => ({
  id,
  entityUri: `${VAULT}/base/e/${id}`,
  typeUri: TYPE,
  facts: { label: name },
  opaqueFacts: [],
  etag: null,
  served: { facts: { label: name }, context: null, etag: null },
});
const few = [record("r1", "Parka"), record("r2", "Knit")];

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 100_000 });
  HTMLElement.prototype.scrollTo = function (this: HTMLElement, to?: ScrollToOptions | number) {
    if (typeof to === "object" && typeof to.top === "number") this.scrollTop = to.top;
    this.dispatchEvent(new Event("scroll"));
  } as typeof HTMLElement.prototype.scrollTo;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Deferred = { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void };
const deferred = (): Deferred => {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

function setup(opts: { records?: BaseRecord[]; narrow?: boolean; newRow?: TableEditing["newRow"] | null; editing?: boolean } = {}) {
  const calls: string[] = [];
  const pending: Deferred[] = [];
  const create = vi.fn((name: string) => {
    calls.push(name);
    const d = deferred();
    pending.push(d);
    return d.promise;
  });
  const table = buildTable({ fields, records: opts.records ?? few, nameOf: (r) => r.facts["label"] ?? "" });
  const newRow = opts.newRow === null ? undefined : (opts.newRow ?? { create });
  const editing: TableEditing | undefined = opts.editing === false ? undefined : { write: async () => undefined, ...(newRow ? { newRow } : {}) };
  const opened: string[] = [];
  render(<RecordTable table={table} onOpenRow={(id) => opened.push(id)} narrow={opts.narrow ?? false} label="Garment stock lines" {...(editing ? { editing } : {})} />);
  return { create, calls, pending, opened };
}
const input = () => screen.getByTestId("table-new-row-name") as HTMLInputElement;
const row = () => screen.getByTestId("table-new-row");
const typeIn = (text: string) => fireEvent.change(input(), { target: { value: text } });
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("table-react: the blank row (TableEditing.newRow)", () => {
  test("N1 drawn: one blank row after the last row, its Name input in the frozen column, the other cells empty", () => {
    setup({ newRow: { create: async () => undefined, placeholder: "Add a garment" } });
    expect(screen.getAllByTestId("table-new-row")).toHaveLength(1);
    const el = input();
    expect(el.type).toBe("text");
    expect(el.getAttribute("aria-label")).toBe("New record name");
    expect(el.placeholder).toBe("Add a garment");
    const first = el.closest("div[class*='sticky']") as HTMLElement;
    expect(first.className).toContain("left-0");
    expect(row().querySelectorAll("input")).toHaveLength(1);
    expect(row().contains(first)).toBe(true);
    const last = document.querySelector('[data-row-id="r2"]') as HTMLElement;
    expect(last.compareDocumentPosition(row()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("N1b default placeholder is Add a record", () => {
    setup();
    expect(input().placeholder).toBe("Add a record");
  });

  test("N2 always present: also with no rows", () => {
    setup({ records: [] });
    expect(screen.getByTestId("table-new-row")).toBeTruthy();
  });

  test("N3 commit: Enter and Tab each call create(trimmed) once; Tab prevents default only when it commits", () => {
    const a = setup();
    typeIn("  Boots  ");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(a.calls).toEqual(["Boots"]);
    cleanup();
    const b = setup();
    typeIn("Scarf");
    const committed = fireEvent.keyDown(input(), { key: "Tab" });
    expect(committed).toBe(false);
    expect(b.calls).toEqual(["Scarf"]);
    cleanup();
    const c = setup();
    const notCommitted = fireEvent.keyDown(input(), { key: "Tab" });
    expect(notCommitted).toBe(true);
    expect(c.calls).toEqual([]);
  });

  test("N4 empty: Enter on empty or blank text calls nothing and changes nothing", () => {
    const a = setup();
    fireEvent.keyDown(input(), { key: "Enter" });
    typeIn("   ");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(a.calls).toEqual([]);
    expect(input().value).toBe("   ");
    expect(row().getAttribute("data-state")).toBe("idle");
  });

  // 0.10.0 (T46-14): was "read-only, saving, further keys ignored". Now the input is never read-only; the name is on a line that says
  // Saving…, the input is empty at once; a name typed next is queued (see RecordTable.newRowQueue.test.tsx).
  test("N5 in flight: the box stays editable, the name is on a Saving… line, the row says saving", () => {
    const a = setup();
    typeIn("Boots");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(input().readOnly).toBe(false);
    expect(input().value).toBe("");
    expect(row().getAttribute("data-state")).toBe("saving");
    expect(screen.getByTestId("table-new-row-pending").getAttribute("data-state")).toBe("saving");
    expect(a.calls).toEqual(["Boots"]);
  });

  test("N6 success: cleared, idle, focus stays in the input", async () => {
    const a = setup();
    typeIn("Boots");
    act(() => input().focus());
    fireEvent.keyDown(input(), { key: "Enter" });
    await act(async () => { a.pending[0]!.resolve(); });
    await settle();
    expect(input().value).toBe("");
    expect(input().readOnly).toBe(false);
    expect(row().getAttribute("data-state")).toBe("idle");
    expect(document.activeElement).toBe(input());
  });

  // 0.10.0: was "text stays, error shown, next Enter retries, editing clears the error". Now the box is empty, the refused name stays on its
  // own line with the message and Try again (the same name is called again); the line stays until it is made or removed.
  test("N7 refusal: the name stays on its line with the message, Try again calls again, editing the box does not clear it", async () => {
    const a = setup();
    typeIn("Boots");
    fireEvent.keyDown(input(), { key: "Enter" });
    await act(async () => { a.pending[0]!.reject(new Error("Name taken")); });
    await settle();
    expect(input().value).toBe("");
    const line = screen.getByTestId("table-new-row-pending");
    expect(line.getAttribute("data-state")).toBe("error");
    expect(line.textContent).toContain("Boots");
    expect(line.textContent).toContain("Name taken");
    fireEvent.click(screen.getByTestId("table-new-row-retry"));
    expect(a.calls).toEqual(["Boots", "Boots"]);
    await act(async () => { a.pending[1]!.reject(new Error("Still no")); });
    await settle();
    expect(screen.getByTestId("table-new-row-pending").textContent).toContain("Still no");
    typeIn("Boots 2");
    expect(screen.getByTestId("table-new-row-pending").getAttribute("data-state")).toBe("error");
  });

  test("N8 Esc clears the text and the error and calls nothing", async () => {
    const a = setup();
    typeIn("Boots");
    fireEvent.keyDown(input(), { key: "Enter" });
    await act(async () => { a.pending[0]!.reject(new Error("No")); });
    await settle();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(input().value).toBe("");
    expect(screen.queryByTestId("table-new-row-error")).toBeNull();
    expect(a.calls).toEqual(["Boots"]);
  });

  test("N9 disabled: a reason means no blank row", () => {
    setup({ newRow: { create: async () => undefined, disabledReason: "This vault is read-only" } });
    expect(screen.queryByTestId("table-new-row")).toBeNull();
  });

  test("N10 not editing, or no newRow: no blank row", () => {
    setup({ editing: false });
    expect(screen.queryByTestId("table-new-row")).toBeNull();
    cleanup();
    setup({ newRow: null });
    expect(screen.queryByTestId("table-new-row")).toBeNull();
  });

  test("N11 narrow: nothing new is drawn", () => {
    setup({ narrow: true });
    expect(screen.queryByTestId("table-new-row")).toBeNull();
  });

  test("N12 keys do not leak: Space and arrows in the input do not open a row or move the selection", () => {
    const a = setup();
    const before = document.querySelector("[data-selected]");
    typeIn("a b");
    fireEvent.keyDown(input(), { key: " " });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    expect(a.opened).toEqual([]);
    expect(document.querySelector("[data-selected]")).toBe(before);
  });

  test("N13 escapes: HTML typed is passed as text and creates no element", () => {
    const a = setup();
    const html = "<img src=x onerror=alert(1)>";
    typeIn(html);
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(a.calls).toEqual([html]);
    expect(document.querySelector("img")).toBeNull();
  });

  test("N14 with 500 rows the blank row is in the document without scrolling", () => {
    const many = Array.from({ length: 500 }, (_, i) => record(`m${i}`, `Item ${i}`));
    setup({ records: many });
    expect(screen.getByTestId("table-new-row")).toBeTruthy();
    expect(document.querySelector('[data-row-id="m499"]')).toBeNull();
  });

  test("N15 two Enters back to back make one call", () => {
    const a = setup();
    typeIn("Boots");
    fireEvent.keyDown(input(), { key: "Enter" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(a.create).toHaveBeenCalledTimes(1);
  });
});

describe("table-react: the blank row, invisible characters (tester A-1)", () => {
  test("Z1 a name of one zero-width space is empty: create not called, row stays idle", () => {
    const a = setup();
    typeIn("​");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(a.create).not.toHaveBeenCalled();
    expect(row().getAttribute("data-state")).toBe("idle");
  });

  test("Z2 a mix of invisible characters and spaces is empty", () => {
    const a = setup();
    typeIn("​ ﻿⁠‌‍");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(a.create).not.toHaveBeenCalled();
    expect(row().getAttribute("data-state")).toBe("idle");
  });

  test("Z3 a real name is passed as typed, normal trim only", () => {
    const a = setup();
    typeIn(" Jason​ ");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(a.calls).toEqual(["Jason​"]);
  });

  test("Z4 blankRowName", () => {
    expect(blankRowName("​")).toBe("");
    expect(blankRowName("​ ﻿⁠")).toBe("");
    expect(blankRowName(" ‌‍ ")).toBe("");
    expect(blankRowName(" Jason​ ")).toBe("Jason​");
    expect(blankRowName("Jason")).toBe("Jason");
    expect(blankRowName("")).toBe("");
    expect(blankRowName("   ")).toBe("");
  });
});
