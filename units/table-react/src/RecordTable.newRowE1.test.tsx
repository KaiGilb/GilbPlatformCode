// Spec: GilbApp table view step 4.8, batch E1 (T9-3, T9-4): onPendingChange tells the host how many entries are waiting, saving or refused;
// two equal names one after the other are two different announcements. (Helpers copied from RecordTable.newRowQueue.test.tsx.)
// was: GilbApp table view step 4.7, batch D1 (T46-14): names typed one after the other in the blank row are never lost. Each Enter puts the
// name in a queue and clears the box at once; the box is never read-only; the queue calls `newRow.create(name, { entry })` one at a time,
// in the order typed; each unfinished entry is drawn as its own line; a refusal keeps its entry with the message and the others go on.
// REAL: `RecordTable` with `editing`. The HOST is a stand-in: `create` is a function of this test with its own delay and refusals.
// Keystrokes: @testing-library/user-event is not a dependency of this library, so `typeName` fires keydown, change and keyup per
// character and, like a browser, changes nothing when the input is read-only.
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { BaseRecord } from "@kaigilb/gilbplatformcode-base-record";
import { buildTable } from "@kaigilb/gilbplatformcode-table-core";
import { fieldsOfType, type FieldDeclarations } from "@kaigilb/gilbplatformcode-type-fields";
import { RecordTable, type TableEditing } from "./RecordTable";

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
const table = buildTable({ fields, records: [record("r1", "Parka")], nameOf: (r) => r.facts["label"] ?? "" });

beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 600 });
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1000 });
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => 100_000 });
});
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Newrow = NonNullable<TableEditing["newRow"]>;
interface Call {
  name: string;
  entry: string | undefined;
  at: number;
}
/** A host `create`: takes `ms`, and refuses the names `refuse` (and the calls it counts as the nth) with a message. */
function host(opts: { ms?: number; refuse?: (name: string, nth: number) => string | null; hold?: boolean } = {}) {
  const calls: Call[] = [];
  const held: { resolve: () => void; reject: (e: Error) => void }[] = [];
  let running = 0;
  let maxRunning = 0;
  const create = vi.fn((name: string, extra?: { entry: string }) => {
    calls.push({ name, entry: extra?.entry, at: Date.now() });
    running++;
    maxRunning = Math.max(maxRunning, running);
    const refusal = opts.refuse ? opts.refuse(name, calls.length) : null;
    return new Promise<void>((resolve, reject) => {
      const done = () => {
        running--;
        if (refusal !== null) reject(new Error(refusal));
        else resolve();
      };
      if (opts.hold) {
        held.push({ resolve: done, reject: () => done() });
      } else setTimeout(done, opts.ms ?? 0);
    });
  }) as unknown as Newrow["create"];
  return { calls, held, create, maxRunning: () => maxRunning };
}
function mount(newRow: Newrow | null) {
  const el = (n: Newrow | null) => <RecordTable table={table} onOpenRow={() => undefined} narrow={false} label="Garment stock lines" editing={{ write: async () => undefined, ...(n ? { newRow: n } : {}) }} />;
  const view = render(el(newRow));
  return { ...view, again: (n: Newrow | null) => view.rerender(el(n)) };
}
const input = () => screen.getByTestId("table-new-row-name") as HTMLInputElement;
const lines = () => screen.queryAllByTestId("table-new-row-pending");
const lineTexts = () => lines().map((l) => l.textContent ?? "");
const flush = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
function typeName(text: string) {
  const el = input();
  for (const ch of text) {
    fireEvent.keyDown(el, { key: ch });
    if (!el.readOnly) fireEvent.change(el, { target: { value: el.value + ch } });
    fireEvent.keyUp(el, { key: ch });
  }
}
const enter = (init: { repeat?: boolean } = {}) => fireEvent.keyDown(input(), { key: "Enter", ...init });
const add = (name: string) => {
  typeName(name);
  enter();
};


const said = () => screen.getByTestId("table-new-row-said").textContent ?? "";

describe("table-react 0.11.0: E1", () => {
  test("E1 onPendingChange: 1, 2 as names are typed; down as they finish; 0 at the end", async () => {
    const h = host({ ms: 100 });
    const seen: number[] = [];
    mount({ create: h.create, onPendingChange: (n) => seen.push(n) });
    add("Ann");
    add("Bob");
    await flush(10);
    expect(seen.at(-1)).toBe(2);
    await flush(100);
    expect(seen.at(-1)).toBe(1);
    await flush(100);
    expect(seen.at(-1)).toBe(0);
    expect(Math.max(...seen)).toBe(2);
  });
  test("E1b a refused entry still counts; Remove makes it 0", async () => {
    const h = host({ ms: 0, refuse: () => "No" });
    const seen: number[] = [];
    mount({ create: h.create, onPendingChange: (n) => seen.push(n) });
    add("Ann");
    await flush(10);
    expect(seen.at(-1)).toBe(1);
    fireEvent.click(screen.getByTestId("table-new-row-remove"));
    await flush(1);
    expect(seen.at(-1)).toBe(0);
  });
  test("E1c a table that goes away reports 0 and hands the names to onUnsent", async () => {
    const h = host({ hold: true });
    const seen: number[] = [];
    const unsent = vi.fn();
    const v = mount({ create: h.create, onPendingChange: (n) => seen.push(n), onUnsent: unsent });
    add("Ann");
    add("Bob");
    v.unmount();
    expect(seen.at(-1)).toBe(0);
    expect(unsent).toHaveBeenCalledWith(["Bob"]);
  });
  test("E1d a host without onPendingChange works as before", async () => {
    const h = host({ ms: 0 });
    mount({ create: h.create });
    add("Ann");
    await flush(10);
    expect(h.calls).toHaveLength(1);
  });
  test("E2 two equal names one after the other: the polite text is different each time, with no visible word added", async () => {
    const h = host({ ms: 0 });
    mount({ create: h.create });
    const texts: string[] = [];
    add("Jason");
    await flush(10);
    texts.push(said());
    add("Jason");
    await flush(10);
    texts.push(said());
    expect(texts[0]).toBe("“Jason” added.");
    expect(texts[1]).not.toBe(texts[0]);
    expect(texts[1]).toBe("“Jason” added. 2 added.");
    // the region is sr-only: nothing of this is drawn
    expect(screen.getByTestId("table-new-row-said").className).toContain("sr-only");
  });
  test("E2b three in a row: every text differs from the one before; different names keep the plain sentence", async () => {
    const h = host({ ms: 0 });
    mount({ create: h.create });
    const texts: string[] = [];
    for (const n of ["Jason", "Jason", "Jason", "Ann"]) {
      add(n);
      await flush(10);
      texts.push(said());
    }
    for (let i = 1; i < texts.length; i++) expect(texts[i]).not.toBe(texts[i - 1]);
    expect(texts[3]).toBe("“Ann” added.");
  });
  test("E2c after the region has emptied the plain sentence is back (a change from nothing)", async () => {
    const h = host({ ms: 0 });
    mount({ create: h.create });
    add("Jason");
    await flush(10);
    await flush(6500);
    expect(said()).toBe("");
    add("Jason");
    await flush(10);
    expect(said()).toBe("“Jason” added.");
  });

  test("C1 checkName refusing a name: create is not called, the text stays in the box, the sentence shows, nothing is queued", async () => {
    const h = host({ ms: 0 });
    const seen: number[] = [];
    mount({ create: h.create, checkName: (n) => (n.length > 5 ? "Too long." : null), onPendingChange: (n) => seen.push(n) });
    typeName("Abcdefg");
    enter();
    await flush(10);
    expect(h.calls).toHaveLength(0);
    expect(input().value).toBe("Abcdefg");
    expect(screen.getByTestId("table-new-row-check").textContent).toBe("Too long.");
    expect(screen.getByTestId("table-new-row-check").getAttribute("role")).toBe("alert");
    expect(lines()).toHaveLength(0);
    expect(seen).toEqual([]);
  });
  test("C2 typing again or Escape takes the sentence away; a name that passes is queued as before", async () => {
    const h = host({ ms: 0 });
    mount({ create: h.create, checkName: (n) => (n.length > 5 ? "Too long." : null) });
    typeName("Abcdefg");
    enter();
    expect(screen.queryByTestId("table-new-row-check")).not.toBeNull();
    fireEvent.change(input(), { target: { value: "Abc" } });
    expect(screen.queryByTestId("table-new-row-check")).toBeNull();
    enter();
    await flush(10);
    expect(h.calls.map((c) => c.name)).toEqual(["Abc"]);
    typeName("Abcdefg");
    enter();
    fireEvent.keyDown(input(), { key: "Escape" });
    expect(screen.queryByTestId("table-new-row-check")).toBeNull();
    expect(input().value).toBe("");
  });
  test("C3 Tab with a refused name keeps the text and does not trap the focus (not prevented); Tab with a good name is still taken", async () => {
    const h = host({ ms: 0 });
    mount({ create: h.create, checkName: (n) => (n.length > 5 ? "Too long." : null) });
    typeName("Abcdefg");
    expect(fireEvent.keyDown(input(), { key: "Tab" })).toBe(true);
    expect(input().value).toBe("Abcdefg");
    expect(screen.getByTestId("table-new-row-check").textContent).toBe("Too long.");
    fireEvent.change(input(), { target: { value: "Abc" } });
    expect(fireEvent.keyDown(input(), { key: "Tab" })).toBe(false);
    await flush(10);
    expect(h.calls.map((c) => c.name)).toEqual(["Abc"]);
  });
  test("C4 a checkName that throws does not lose the name: it is queued", async () => {
    const h = host({ ms: 0 });
    mount({ create: h.create, checkName: () => { throw new Error("x"); } });
    add("Ann");
    await flush(10);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
  });
});

