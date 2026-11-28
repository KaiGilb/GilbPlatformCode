// Spec: GilbApp table view step 4.3, batch A: `TableEditing.addColumn`, an "Add a column" button at the end of the header and a panel in
// which the person finds a live field and picks it. REAL: `RecordTable` with `editing`. The HOST is a stand-in: `search` and `add` are
// functions of this test (deferred promises), and they make no claim about what the vault holds. Nothing is picked for the person.
// jsdom lays nothing out: the panel's place is not proved here.
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { BaseRecord } from "@kaigilb/gilbplatformcode-base-record";
import { buildTable } from "@kaigilb/gilbplatformcode-table-core";
import { fieldsOfType, type FieldDeclarations } from "@kaigilb/gilbplatformcode-type-fields";
import { RecordTable, type TableEditing } from "./RecordTable";
import type { ColumnCandidate } from "./AddColumn";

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
  served: { facts: { label: name, altText: "warm" }, context: null, etag: null },
});
const few = [record("r1", "Parka"), record("r2", "Knit")];

const COUNTRY: ColumnCandidate = { term: `${MASTER}/base/t/Country`, label: "Country", status: "Suggested", text: "The country a person lives in." };
const CITY: ColumnCandidate = { term: `${MASTER}/base/t/City`, label: "City", status: "Established" };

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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: Error) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Answer = { candidates: ColumnCandidate[] };
interface Setup {
  searches: string[];
  searchWaits: Deferred<Answer>[];
  adds: ColumnCandidate[];
  addWaits: Deferred<void>[];
}
/** Draws the table with fake timers; `search` and `add` each hand back a deferred promise the test settles. */
function setup(opts: { addColumn?: TableEditing["addColumn"] | null; narrow?: boolean; autoSearch?: Answer } = {}): Setup {
  vi.useFakeTimers();
  const s: Setup = { searches: [], searchWaits: [], adds: [], addWaits: [] };
  const addColumn: TableEditing["addColumn"] | undefined =
    opts.addColumn === null
      ? undefined
      : (opts.addColumn ?? {
          search: (q: string) => {
            s.searches.push(q);
            if (opts.autoSearch) return Promise.resolve(opts.autoSearch);
            const d = deferred<Answer>();
            s.searchWaits.push(d);
            return d.promise;
          },
          add: (c: ColumnCandidate) => {
            s.adds.push(c);
            const d = deferred<void>();
            s.addWaits.push(d);
            return d.promise;
          },
        });
  const table = buildTable({ fields, records: few, nameOf: (r) => r.facts["label"] ?? "" });
  render(
    <RecordTable
      table={table}
      onOpenRow={() => undefined}
      narrow={opts.narrow ?? false}
      label="Garment stock lines"
      editing={{ write: async () => undefined, ...(addColumn ? { addColumn } : {}) }}
    />,
  );
  return s;
}
const flush = () => act(async () => { await Promise.resolve(); });
const pause = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const open = () => fireEvent.click(screen.getByTestId("table-add-column"));
const finder = () => screen.getByLabelText("Find a field") as HTMLInputElement;
const type = (text: string) => fireEvent.change(finder(), { target: { value: text } });
const options = () => screen.queryAllByTestId("add-column-option");
/** Opens the panel, types `country`, lets the pause pass and answers with `answer`. */
async function found(s: Setup, answer: Answer = { candidates: [COUNTRY, CITY] }) {
  open();
  type("country");
  await pause();
  await act(async () => { s.searchWaits[0]?.resolve(answer); });
}

describe("table-react: Add a column (TableEditing.addColumn)", () => {
  test("A1 the button is drawn when addColumn is given, and not when it is not", () => {
    setup();
    const b = screen.getByTestId("table-add-column");
    expect(b.textContent).toBe("+");
    expect(b.getAttribute("aria-label")).toBe("Add a column");
    expect(b.closest('[role="row"]')?.getAttribute("aria-rowindex")).toBe("1");
    cleanup();
    setup({ addColumn: null });
    expect(screen.queryByTestId("table-add-column")).toBeNull();
  });

  test("A2 a disabledReason draws it disabled, with the reason as its title; it does not open", () => {
    setup({ addColumn: { search: async () => ({ candidates: [] }), add: async () => undefined, disabledReason: "This vault is read-only" } });
    const b = screen.getByTestId("table-add-column") as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    expect(b.title).toBe("This vault is read-only");
    fireEvent.click(b);
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    cleanup();
    setup({ addColumn: { search: async () => ({ candidates: [] }), add: async () => undefined, disabledReason: null } });
    expect((screen.getByTestId("table-add-column") as HTMLButtonElement).disabled).toBe(false);
  });

  test("A3 one letter asks nothing; two or more ask once, after the pause and not per keystroke, with the words trimmed", async () => {
    const s = setup();
    open();
    expect(screen.getByTestId("add-column-panel")).toBeTruthy();
    expect(document.activeElement).toBe(finder());
    type("c");
    await pause(1000);
    expect(s.searches).toEqual([]);
    type("co");
    await pause(100);
    type("cou");
    await pause(100);
    type("  country ");
    await pause(249);
    expect(s.searches).toEqual([]);
    await pause(1);
    expect(s.searches).toEqual(["country"]);
    await pause(1000);
    expect(s.searches).toEqual(["country"]);
  });

  test("A3b while the answer is awaited a muted Searching line shows", async () => {
    const s = setup();
    open();
    type("country");
    await pause();
    expect(screen.getByTestId("add-column-results").textContent).toContain("Searching…");
    await act(async () => { s.searchWaits[0]?.resolve({ candidates: [COUNTRY] }); });
    expect(screen.getByTestId("add-column-results").textContent).not.toContain("Searching…");
  });

  test("A4 each option shows the label, the status, the term address and the text cut at 140 characters, as text", async () => {
    const long = "x".repeat(141);
    const s = setup();
    await found(s, { candidates: [COUNTRY, { term: `${MASTER}/base/t/Long`, label: "Long", status: "Suggested", text: long }, { term: `${MASTER}/base/t/Even`, label: "Even", status: "Suggested", text: "y".repeat(140) }] });
    const list = screen.getByTestId("add-column-results");
    expect(list.getAttribute("role")).toBe("listbox");
    const [a, b, c] = options();
    expect(a?.getAttribute("role")).toBe("option");
    expect(a?.textContent).toContain("Country");
    expect(a?.textContent).toContain("Suggested");
    expect(a?.textContent).toContain(COUNTRY.term);
    expect(a?.textContent).toContain("The country a person lives in.");
    expect(b?.textContent).toContain("x".repeat(140) + "…");
    expect(b?.textContent).not.toContain("x".repeat(141));
    expect(c?.textContent).toContain("y".repeat(140));
    expect(c?.textContent).not.toContain("…");
  });

  test("A5 after the results nothing is active, and Enter calls nothing", async () => {
    const s = setup();
    await found(s);
    expect(options()).toHaveLength(2);
    expect(finder().hasAttribute("aria-activedescendant")).toBe(false);
    expect(options().map((o) => o.getAttribute("aria-selected"))).toEqual(["false", "false"]);
    fireEvent.keyDown(finder(), { key: "Enter" });
    expect(s.adds).toEqual([]);
  });

  test("A6 ArrowDown then Enter adds the first candidate; ArrowDown again moves on; ArrowUp moves back", async () => {
    const s = setup();
    await found(s);
    fireEvent.keyDown(finder(), { key: "ArrowDown" });
    expect(finder().getAttribute("aria-activedescendant")).toBe(options()[0]?.id);
    fireEvent.keyDown(finder(), { key: "ArrowDown" });
    expect(finder().getAttribute("aria-activedescendant")).toBe(options()[1]?.id);
    fireEvent.keyDown(finder(), { key: "ArrowUp" });
    expect(finder().getAttribute("aria-activedescendant")).toBe(options()[0]?.id);
    fireEvent.keyDown(finder(), { key: "Enter" });
    expect(s.adds).toEqual([COUNTRY]);
  });

  test("A7 a click adds that candidate", async () => {
    const s = setup();
    await found(s);
    fireEvent.click(options()[1] as HTMLElement);
    expect(s.adds).toEqual([CITY]);
  });

  test("A8 while pending the panel says Adding, a second pick is ignored, and a resolve closes the panel and clears the input", async () => {
    const s = setup();
    await found(s);
    fireEvent.click(options()[0] as HTMLElement);
    expect(screen.getByTestId("add-column-panel").textContent).toContain("Adding Country…");
    fireEvent.click(options()[1] as HTMLElement);
    fireEvent.keyDown(finder(), { key: "ArrowDown" });
    fireEvent.keyDown(finder(), { key: "Enter" });
    expect(s.adds).toEqual([COUNTRY]);
    await act(async () => { s.addWaits[0]?.resolve(); });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    open();
    expect(finder().value).toBe("");
    expect(options()).toHaveLength(0);
  });

  test("A9 a rejection shows its message in an alert and the panel stays open with its results", async () => {
    const s = setup();
    await found(s);
    fireEvent.click(options()[0] as HTMLElement);
    await act(async () => { s.addWaits[0]?.reject(new Error("The view could not be saved")); });
    const alert = screen.getByTestId("add-column-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toBe("The view could not be saved");
    expect(screen.getByTestId("add-column-panel")).toBeTruthy();
    expect(options()).toHaveLength(2);
    expect(screen.getByTestId("add-column-panel").textContent).not.toContain("Adding");
    fireEvent.click(options()[0] as HTMLElement);
    expect(s.adds).toEqual([COUNTRY, COUNTRY]);
  });

  test("A10 no candidate says so, naming the words", async () => {
    const s = setup();
    await found(s, { candidates: [] });
    const none = screen.getByTestId("add-column-none");
    expect(none.textContent).toBe("No live field is named “country”. New names come with a later step.");
    expect(options()).toHaveLength(0);
  });

  test("A11 a search that rejects shows an alert with its message", async () => {
    const s = setup();
    open();
    type("country");
    await pause();
    await act(async () => { s.searchWaits[0]?.reject(new Error("offline")); });
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toBe("The fields could not be searched. offline");
  });

  test("A12 a late answer to an older query does not replace the newer one", async () => {
    const s = setup();
    open();
    type("country");
    await pause();
    type("city");
    await pause();
    expect(s.searches).toEqual(["country", "city"]);
    await act(async () => { s.searchWaits[1]?.resolve({ candidates: [CITY] }); });
    expect(options().map((o) => o.textContent)).toEqual([expect.stringContaining("City")]);
    await act(async () => { s.searchWaits[0]?.resolve({ candidates: [COUNTRY] }); });
    expect(options()).toHaveLength(1);
    expect(options()[0]?.textContent).toContain("City");
    expect(options()[0]?.textContent).not.toContain("Country");
  });

  test("A13 Escape closes the panel and adds nothing; so does a click outside", async () => {
    const s = setup();
    await found(s);
    fireEvent.keyDown(finder(), { key: "ArrowDown" });
    fireEvent.keyDown(finder(), { key: "Escape" });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(s.adds).toEqual([]);
    await found(s, { candidates: [COUNTRY] }).catch(() => undefined);
    cleanup();
    const t = setup();
    open();
    expect(screen.getByTestId("add-column-panel")).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(t.adds).toEqual([]);
  });

  test("A14 a hostile label is shown as text: no element comes of it", async () => {
    const s = setup();
    const hostile = "<img src=x onerror=alert(1)>";
    await found(s, { candidates: [{ term: `${MASTER}/base/t/Evil`, label: hostile, status: "<b>Suggested</b>", text: "<script>alert(2)</script>" }] });
    const panel = screen.getByTestId("add-column-panel");
    expect(panel.textContent).toContain(hostile);
    expect(panel.querySelector("img")).toBeNull();
    expect(panel.querySelector("b")).toBeNull();
    expect(panel.querySelector("script")).toBeNull();
  });

  test("A15 narrow mode draws no button", () => {
    setup({ narrow: true });
    expect(screen.queryByTestId("table-add-column")).toBeNull();
  });

  test("A16 keys pressed in the panel do not move the grid's selection", async () => {
    const s = setup({ autoSearch: { candidates: [COUNTRY, CITY] } });
    const cell = document.querySelector('[data-row-id="r1"] [data-column-id="a:altText"]') as HTMLElement;
    fireEvent.click(cell);
    expect(cell.getAttribute("aria-selected")).toBe("true");
    open();
    type("country");
    await pause();
    await flush();
    for (const key of ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", " ", "Home"]) fireEvent.keyDown(finder(), { key });
    expect(cell.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll('[aria-selected="true"][data-column-id]')).toHaveLength(1);
    expect(s.adds).toEqual([]);
  });

  test("A17 a refused click-pick puts the focus back in the search box, with its text and results; Escape then closes the panel", async () => {
    const s = setup();
    await found(s);
    fireEvent.click(options()[1] as HTMLElement);
    expect(s.adds).toHaveLength(1);
    // The mouse press moved the focus off the box, as a browser does.
    (options()[1] as HTMLElement).tabIndex = -1;
    (options()[1] as HTMLElement).focus();
    expect(document.activeElement).not.toBe(finder());
    await act(async () => s.addWaits[0]?.reject(new Error("That column is already in the view")));
    await flush();
    expect(screen.getByTestId("add-column-error").textContent).toContain("already in the view");
    expect(document.activeElement).toBe(finder());
    expect(finder().value).toBe("country");
    expect(options()).toHaveLength(2);
    fireEvent.keyDown(document.activeElement as Element, { key: "Escape" });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(s.adds).toHaveLength(1);
  });

  test("A18 Escape with the focus on an option closes the panel", async () => {
    const s = setup();
    await found(s);
    const opt = options()[0] as HTMLElement;
    opt.tabIndex = -1;
    opt.focus();
    expect(document.activeElement).toBe(opt);
    fireEvent.keyDown(opt, { key: "Escape" });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(s.adds).toEqual([]);
  });

  test("A19 Escape closes the panel wherever the focus is, even on the page body", async () => {
    const s = setup();
    await found(s);
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(s.adds).toEqual([]);
  });

  test("A20 a mousedown on the panel's own padding keeps the focus in the search box", async () => {
    const s = setup();
    await found(s);
    (document.activeElement as HTMLElement).blur();
    fireEvent.mouseDown(screen.getByTestId("add-column-panel"));
    expect(document.activeElement).toBe(finder());
    expect(screen.getByTestId("add-column-panel")).toBeTruthy();
    expect(options()).toHaveLength(2);
  });
});
