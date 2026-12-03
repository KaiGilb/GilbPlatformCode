// Spec: GilbApp table view step 4.7, batch D1 (T46-14): names typed one after the other in the blank row are never lost. Each Enter puts the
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

describe("table-react 0.10.0: names typed in the blank row are queued (T46-14)", () => {
  test("Q1 five names 10 ms apart, each create takes 500 ms: five calls, in order, each once, one at a time, the box editable and focused all the time", async () => {
    const h = host({ ms: 500 });
    mount({ create: h.create });
    act(() => input().focus());
    const names = ["Ann", "Bob", "Cy", "Di", "Ed"];
    for (const n of names) {
      add(n);
      expect(input().readOnly).toBe(false);
      expect(input().value).toBe("");
      expect(document.activeElement).toBe(input());
      await flush(10);
      expect(input().readOnly).toBe(false);
    }
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
    await flush(2600);
    expect(h.calls.map((c) => c.name)).toEqual(names);
    expect(h.maxRunning()).toBe(1);
    expect(lines()).toHaveLength(0);
    expect(input().readOnly).toBe(false);
    expect(document.activeElement).toBe(input());
  });

  test("Q1b a key typed while a name is being saved reaches the box (never refused)", async () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    add("Ann");
    expect(h.calls).toHaveLength(1);
    typeName("Bo");
    expect(input().value).toBe("Bo");
  });

  test("Q2 the third is refused: 1, 2, 4, 5 are made, 3 stays with its message, Retry makes it with the same entry", async () => {
    let allow3 = false;
    const h = host({ ms: 50, refuse: (name) => (name === "Cy" && !allow3 ? "Name taken" : null) });
    mount({ create: h.create });
    for (const n of ["Ann", "Bob", "Cy", "Di", "Ed"]) add(n);
    await flush(1000);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann", "Bob", "Cy", "Di", "Ed"]);
    expect(lines()).toHaveLength(1);
    const line = lines()[0]!;
    expect(line.getAttribute("data-state")).toBe("error");
    expect(line.textContent).toContain("Cy");
    expect(line.textContent).toContain("Name taken");
    const firstEntry = h.calls[2]!.entry;
    expect(firstEntry).toBeTruthy();
    allow3 = true;
    fireEvent.click(within(line).getByTestId("table-new-row-retry"));
    await flush(100);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann", "Bob", "Cy", "Di", "Ed", "Cy"]);
    expect(h.calls[5]!.entry).toBe(firstEntry);
    expect(lines()).toHaveLength(0);
  });

  test("Q2b Retry puts the entry at the end of the queue", async () => {
    const order: string[] = [];
    const held: (() => void)[] = [];
    const create: Newrow["create"] = (name) => {
      order.push(name);
      if (order.length === 1) return Promise.reject(new Error("No"));
      return new Promise<void>((res) => held.push(res));
    };
    mount({ create });
    add("Ann");
    await flush(5);
    add("Bob");
    add("Cy");
    expect(order).toEqual(["Ann", "Bob"]);
    fireEvent.click(screen.getByTestId("table-new-row-retry"));
    for (let i = 0; i < 3; i++) {
      held.shift()?.();
      await flush(5);
    }
    expect(order).toEqual(["Ann", "Bob", "Cy", "Ann"]);
  });

  test("Q3 each entry has its own entry id, the same on every retry of it", async () => {
    let refuse = 2;
    const h = host({ ms: 0, refuse: (name) => (name === "Bob" && refuse-- > 0 ? "No" : null) });
    mount({ create: h.create });
    add("Ann");
    add("Bob");
    await flush(5);
    fireEvent.click(screen.getByTestId("table-new-row-retry"));
    await flush(5);
    fireEvent.click(screen.getByTestId("table-new-row-retry"));
    await flush(5);
    const by = (n: string) => h.calls.filter((c) => c.name === n).map((c) => c.entry);
    expect(by("Bob")).toHaveLength(3);
    expect(new Set(by("Bob")).size).toBe(1);
    expect(by("Ann")[0]).toBeTruthy();
    expect(by("Ann")[0]).not.toBe(by("Bob")[0]);
  });

  test("Q4 unmounted with one in flight and two waiting: the one in flight finishes, the two go to onUnsent, once, and are never sent", async () => {
    const h = host({ hold: true });
    const onUnsent = vi.fn();
    const v = mount({ create: h.create, onUnsent } as Newrow);
    add("Ann");
    add("Bob");
    add("Cy");
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
    v.unmount();
    expect(onUnsent).toHaveBeenCalledTimes(1);
    expect(onUnsent).toHaveBeenCalledWith(["Bob", "Cy"]);
    await act(async () => { h.held[0]!.resolve(); });
    await flush(100);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
    expect(onUnsent).toHaveBeenCalledTimes(1);
  });

  // 0.10.1: the blank row going away no longer ends the queue (only the RecordTable going away does); see L3.
  test("Q4b without onUnsent the names are dropped when the table goes and nothing throws; newRow removed is not the table going", async () => {
    const h = host({ hold: true });
    const onUnsent = vi.fn();
    const v = mountX({ newRow: { create: h.create, onUnsent } });
    add("Ann");
    add("Bob");
    v.show({ newRow: null });
    expect(onUnsent).not.toHaveBeenCalled();
    v.unmount();
    expect(onUnsent).toHaveBeenCalledWith(["Bob"]);
    cleanup();
    const h2 = host({ hold: true });
    const v2 = mount({ create: h2.create });
    add("Ann");
    add("Bob");
    expect(() => v2.unmount()).not.toThrow();
    await act(async () => { h2.held[0]!.resolve(); });
    expect(h2.calls.map((c) => c.name)).toEqual(["Ann"]);
  });

  test("Q4c nothing waiting: onUnsent is not called", () => {
    const h = host({ ms: 0 });
    const onUnsent = vi.fn();
    const v = mount({ create: h.create, onUnsent } as Newrow);
    v.unmount();
    expect(onUnsent).not.toHaveBeenCalled();
  });

  test("Q5 hostile text: names are text nodes, they make no element, and the call gets them as typed", async () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    const html = "<img src=x onerror=alert(1)>";
    const html2 = "<b>bold</b>";
    add(html);
    add(html2);
    expect(h.calls[0]!.name).toBe(html);
    expect(document.querySelector("img")).toBeNull();
    expect(document.querySelector("b")).toBeNull();
    expect(lines()[0]!.textContent).toContain(html);
    expect(lines()[1]!.textContent).toContain(html2);
  });

  // 0.10.1: the cap of five counts only the waiting ones; the one being saved is always drawn (was: 5 lines and "and 7 more").
  test("Q6 twelve names: the one saving and five waiting are drawn, and 'and 6 more'", async () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    for (let i = 1; i <= 12; i++) add(`N${i}`);
    expect(lines()).toHaveLength(6);
    const more = screen.getByTestId("table-new-row-more");
    expect(more.textContent).toBe("and 6 more");
    expect(lineTexts()[0]).toContain("N1");
    expect(lines()[0]!.getAttribute("data-state")).toBe("saving");
    expect(lineTexts()[5]).toContain("N6");
  });

  test("Q7 a double Enter on one name is one record; key auto-repeat of Enter does nothing; the same name typed twice is two records", async () => {
    const h = host({ ms: 10 });
    mount({ create: h.create });
    typeName("Jason");
    enter();
    enter();
    expect(h.calls).toHaveLength(1);
    typeName("Anna");
    enter({ repeat: true });
    expect(input().value).toBe("Anna");
    expect(h.calls).toHaveLength(1);
    enter();
    typeName("Jason");
    enter();
    await flush(100);
    expect(h.calls.map((c) => c.name)).toEqual(["Jason", "Anna", "Jason"]);
    expect(new Set(h.calls.map((c) => c.entry)).size).toBe(3);
  });

  test("Q8 Tab with a name queues it, keeps the focus in the box and prevents the default; Tab with nothing does not", () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    act(() => input().focus());
    typeName("Ann");
    expect(fireEvent.keyDown(input(), { key: "Tab" })).toBe(false);
    expect(input().value).toBe("");
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
    expect(fireEvent.keyDown(input(), { key: "Tab" })).toBe(true);
    expect(input().readOnly).toBe(false);
  });

  test("Q9 the line says Waiting… or Saving… in words, with its state", async () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    add("Ann");
    add("Bob");
    const [a, b] = lines();
    expect(a!.getAttribute("data-state")).toBe("saving");
    expect(a!.textContent).toContain("Saving…");
    expect(a!.textContent).toContain("Ann");
    expect(b!.getAttribute("data-state")).toBe("waiting");
    expect(b!.textContent).toContain("Waiting…");
    expect(b!.textContent).not.toContain("Saving…");
  });

  test("Q10 the lines sit between the last row and the blank row", () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    add("Ann");
    const last = document.querySelector('[data-row-id="r1"]') as HTMLElement;
    const blank = screen.getByTestId("table-new-row");
    expect(last.compareDocumentPosition(lines()[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(lines()[0]!.compareDocumentPosition(blank) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("Q11 the live regions: a success is said politely, a refusal as an alert", async () => {
    const h = host({ ms: 5, refuse: (name) => (name === "Bob" ? "Name taken" : null) });
    mount({ create: h.create });
    add("Jason");
    await flush(20);
    const polite = document.querySelector('[aria-live="polite"]') as HTMLElement;
    expect(polite.textContent).toContain("“Jason” added.");
    add("Bob");
    await flush(20);
    const alerts = Array.from(document.querySelectorAll('[role="alert"]')).map((e) => e.textContent);
    expect(alerts).toContain("“Bob” was not added: Name taken");
  });

  test("Q11b what was said is emptied after a few seconds; the alert element exists only while it has words", async () => {
    const h = host({ ms: 5, refuse: () => "No" });
    mount({ create: h.create });
    expect(document.querySelector('[role="alert"]')).toBeNull();
    add("Bob");
    await flush(20);
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    await flush(7000);
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });

  test("Q12 a refused line has named Try again and Remove buttons; Remove drops it, the next names go on", async () => {
    const h = host({ ms: 5, refuse: (name) => (name === "Ann" ? "No" : null) });
    mount({ create: h.create });
    add("Ann");
    add("Bob");
    await flush(50);
    const line = lines()[0]!;
    expect(within(line).getByRole("button", { name: /try again/i })).toBeTruthy();
    fireEvent.click(within(line).getByRole("button", { name: /remove/i }));
    expect(lines()).toHaveLength(0);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann", "Bob"]);
  });

  test("Q13 after a success the focus is not moved (the person may be in a cell by now)", async () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    add("Ann");
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    await act(async () => { h.held[0]!.resolve(); });
    await flush(5);
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  test("Q14 after a refusal the focus is not moved either", async () => {
    const h = host({ hold: true, refuse: () => "No" });
    mount({ create: h.create });
    add("Ann");
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    await act(async () => { h.held[0]!.resolve(); });
    await flush(5);
    expect(document.activeElement).toBe(other);
    other.remove();
  });

  test("Q15 a create that throws at once is a refusal of that entry; the rest go on", async () => {
    let n = 0;
    const calls: string[] = [];
    const create: Newrow["create"] = (name) => {
      calls.push(name);
      if (++n === 1) throw new Error("Broken");
      return Promise.resolve();
    };
    mount({ create });
    add("Ann");
    add("Bob");
    await flush(10);
    expect(calls).toEqual(["Ann", "Bob"]);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.textContent).toContain("Broken");
  });

  test("Q16 a name of only invisible characters is not queued", () => {
    const h = host({ hold: true });
    mount({ create: h.create });
    typeName("​‍");
    enter();
    expect(h.calls).toEqual([]);
    expect(lines()).toHaveLength(0);
  });
});

// ---- 0.10.1: the queue lives as long as the RecordTable does, not the blank row ----
interface View {
  table?: typeof table | null;
  loading?: boolean;
  narrow?: boolean;
  newRow?: Newrow | null;
}
function mountX(first: View) {
  const el = (v: View) => (
    <RecordTable
      table={v.table === undefined ? table : v.table}
      loading={v.loading ?? false}
      onOpenRow={() => undefined}
      narrow={v.narrow ?? false}
      label="Garment stock lines"
      editing={{ write: async () => undefined, ...(v.newRow ? { newRow: v.newRow } : {}) }}
    />
  );
  let current = first;
  const view = render(el(current));
  return { ...view, show: (next: View) => { current = { ...current, ...next }; view.rerender(el(current)); } };
}
const boxText = () => (screen.queryByTestId("table-new-row-name") as HTMLInputElement | null)?.value;

describe("table-react 0.10.1: a loading table, a narrow flip or a missing blank row does not end the queue (T46-14 review)", () => {
  test("L1 the table is null for 300 ms with three names waiting and 'An' half typed: three creates in order, 'An' still there, no onUnsent", async () => {
    const h = host({ ms: 100 });
    const onUnsent = vi.fn();
    const v = mountX({ newRow: { create: h.create, onUnsent } });
    add("Ann");
    add("Bob");
    add("Cy");
    typeName("An");
    v.show({ table: null });
    expect(screen.queryByTestId("table-new-row-name")).toBeNull();
    expect(lines().length).toBeGreaterThan(0);
    await flush(300);
    v.show({ table: table });
    expect(h.calls.map((c) => c.name)).toEqual(["Ann", "Bob", "Cy"]);
    expect(boxText()).toBe("An");
    expect(onUnsent).not.toHaveBeenCalled();
    expect(lines()).toHaveLength(0);
  });

  test("L1b the same with loading true", async () => {
    const h = host({ ms: 50 });
    const onUnsent = vi.fn();
    const v = mountX({ newRow: { create: h.create, onUnsent } });
    add("Ann");
    add("Bob");
    typeName("An");
    v.show({ loading: true });
    await flush(200);
    v.show({ loading: false });
    expect(h.calls.map((c) => c.name)).toEqual(["Ann", "Bob"]);
    expect(boxText()).toBe("An");
    expect(onUnsent).not.toHaveBeenCalled();
  });

  test("L2 the layout flips to narrow and back: the queue goes on, its lines are drawn in the list, the text is back", async () => {
    const h = host({ ms: 100 });
    const onUnsent = vi.fn();
    const v = mountX({ newRow: { create: h.create, onUnsent } });
    add("Ann");
    add("Bob");
    typeName("An");
    v.show({ narrow: true });
    expect(screen.queryByTestId("table-new-row-name")).toBeNull();
    expect(lines().length).toBe(2);
    expect(lines()[0]!.getAttribute("role")).toBe("listitem");
    await flush(300);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann", "Bob"]);
    v.show({ narrow: false });
    expect(boxText()).toBe("An");
    expect(onUnsent).not.toHaveBeenCalled();
  });

  test("L2b a refusal while narrow is seen, with its message and buttons", async () => {
    const h = host({ ms: 10, refuse: () => "Name taken" });
    // No blank row is drawn in the narrow list, so the name is typed before the flip.
    const v = mountX({ newRow: { create: h.create } });
    add("Ann");
    v.show({ narrow: true });
    await flush(50);
    const line = lines()[0]!;
    expect(line.getAttribute("data-state")).toBe("error");
    expect(line.textContent).toContain("Name taken");
    expect(within(line).getByTestId("table-new-row-retry")).toBeTruthy();
    expect(within(line).getByTestId("table-new-row-remove")).toBeTruthy();
  });

  test("L3 newRow removed and back: nothing is sent meanwhile, the lines say Waiting… with Remove, and it goes on when the row is back", async () => {
    const h = host({ hold: true });
    const onUnsent = vi.fn();
    const nr: Newrow = { create: h.create, onUnsent };
    const v = mountX({ newRow: nr });
    add("Ann");
    add("Bob");
    add("Cy");
    v.show({ newRow: null });
    await act(async () => { h.held[0]!.resolve(); });
    await flush(50);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
    const waiting = lines();
    expect(waiting.map((l) => l.getAttribute("data-state"))).toEqual(["waiting", "waiting"]);
    expect(within(waiting[0]!).getByTestId("table-new-row-remove")).toBeTruthy();
    v.show({ newRow: nr });
    await flush(5);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann", "Bob"]);
    expect(onUnsent).not.toHaveBeenCalled();
  });

  test("L3b a disabledReason for good: the same, and Remove drops a waiting name", async () => {
    const h = host({ hold: true });
    const v = mountX({ newRow: { create: h.create } });
    add("Ann");
    add("Bob");
    v.show({ newRow: { create: h.create, disabledReason: "This vault is read-only" } });
    await act(async () => { h.held[0]!.resolve(); });
    await flush(50);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
    fireEvent.click(within(lines()[0]!).getByTestId("table-new-row-remove"));
    expect(lines()).toHaveLength(0);
  });

  test("L4 the RecordTable goes away with one in flight and two waiting: the two go to onUnsent; the one in flight fails later: its name goes in a second call", async () => {
    const h = host({ hold: true, refuse: (name) => (name === "Ann" ? "Boom" : null) });
    const onUnsent = vi.fn();
    const v = mountX({ newRow: { create: h.create, onUnsent } });
    add("Ann");
    add("Bob");
    add("Cy");
    v.unmount();
    expect(onUnsent).toHaveBeenCalledTimes(1);
    expect(onUnsent).toHaveBeenLastCalledWith(["Bob", "Cy"]);
    await act(async () => { h.held[0]!.resolve(); });
    await flush(20);
    expect(onUnsent).toHaveBeenCalledTimes(2);
    expect(onUnsent).toHaveBeenLastCalledWith(["Ann"]);
    expect(h.calls.map((c) => c.name)).toEqual(["Ann"]);
  });

  test("L4b the one in flight succeeds after the RecordTable is gone: nothing more is handed over", async () => {
    const h = host({ hold: true });
    const onUnsent = vi.fn();
    const v = mountX({ newRow: { create: h.create, onUnsent } });
    add("Ann");
    v.unmount();
    await act(async () => { h.held[0]!.resolve(); });
    await flush(20);
    expect(onUnsent).not.toHaveBeenCalled();
  });

  test("L5 eight names, six refused: all six refused lines are drawn, with message and buttons, and no 'and N more'", async () => {
    const h = host({ ms: 1, refuse: (name) => (["N2", "N3", "N4", "N5", "N6", "N7"].includes(name) ? `No ${name}` : null) });
    mountX({ newRow: { create: h.create } });
    for (let i = 1; i <= 8; i++) add(`N${i}`);
    await flush(100);
    expect(h.calls).toHaveLength(8);
    expect(lines()).toHaveLength(6);
    expect(screen.queryByTestId("table-new-row-more")).toBeNull();
    for (const l of lines()) {
      expect(l.getAttribute("data-state")).toBe("error");
      expect(within(l).getByTestId("table-new-row-retry")).toBeTruthy();
      expect(within(l).getByTestId("table-new-row-remove")).toBeTruthy();
    }
  });

  test("L5b refused lines stay drawn while more than five are waiting; the order is the queue's", async () => {
    let n = 0;
    const held: (() => void)[] = [];
    const create: Newrow["create"] = () => {
      n++;
      if (n === 1) return Promise.reject(new Error("No"));
      return new Promise<void>((r) => held.push(r));
    };
    mountX({ newRow: { create } });
    add("Bad");
    await flush(5);
    for (let i = 1; i <= 9; i++) add(`W${i}`);
    expect(lineTexts()[0]).toContain("Bad");
    expect(lines()[0]!.getAttribute("data-state")).toBe("error");
    expect(lines()[1]!.getAttribute("data-state")).toBe("saving");
    expect(lines()).toHaveLength(1 + 1 + 5);
    expect(screen.getByTestId("table-new-row-more").textContent).toBe("and 3 more");
  });

  test("L6 after a loading flash the focus is back in the box only if it was there and is on the page body now", async () => {
    const h = host({ hold: true });
    const v = mountX({ newRow: { create: h.create } });
    act(() => input().focus());
    v.show({ table: null });
    v.show({ table });
    expect(document.activeElement).toBe(input());
    const other = document.createElement("button");
    document.body.appendChild(other);
    other.focus();
    v.show({ table: null });
    v.show({ table });
    expect(document.activeElement).toBe(other);
    other.remove();
    v.show({ table: null });
    v.show({ table });
    expect(document.activeElement).not.toBe(input());
  });

  test("L7 the half-typed text survives a loading flash with nothing queued", () => {
    const h = host({ hold: true });
    const v = mountX({ newRow: { create: h.create } });
    typeName("Half");
    v.show({ table: null });
    v.show({ table });
    expect(boxText()).toBe("Half");
  });
});
