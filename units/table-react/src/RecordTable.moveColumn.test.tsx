// Spec: GilbApp table view step 4.4, batch A: `TableEditing.moveColumn`, a menu on a view column's header with "Move left" and "Move right".
// REAL: `RecordTable` with `editing`. The HOST is a stand-in: `moveColumn` is a function of this test (a deferred promise) and makes no
// claim about what the vault holds. jsdom lays nothing out: the menu's place is not proved here.
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { BaseRecord } from "@kaigilb/gilbplatformcode-base-record";
import { buildTable } from "@kaigilb/gilbplatformcode-table-core";
import { fieldIndex, fieldsOfType, type FieldDeclarations } from "@kaigilb/gilbplatformcode-type-fields";
import { RecordTable, type TableEditing } from "./RecordTable";

const MASTER = "https://ontology.platform.example.test";
const VAULT = "https://vault.example.test";
const TYPE = `${MASTER}/base/t/GarmentStockLine`;
const PERSON = `${MASTER}/base/t/Person`;
const term = (name: string, binding: string, label: string, of: string) => ({
  "@id": `${MASTER}/base/t/${name}`,
  "a:predicateAttribute": binding,
  "a:label": label,
  "a:encoding": "inline-literal:text",
  "a:cardinality": "single",
  "a:fieldOf": { "@id": of },
});
const declarations: FieldDeclarations = {
  origin: MASTER,
  fieldTerms: [term("AltText", "a:altText", "stock note", TYPE)],
  requiredTerms: [],
  complete: true,
  incompleteAt: [],
};
const fields = fieldsOfType(declarations, "GarmentStockLine");
const index = fieldIndex({
  origin: MASTER,
  fieldTerms: [term("Country", "a:country", "Country", PERSON), term("Phone", "a:phone", "Phone", PERSON), term("City", "a:city", "City", PERSON)],
  requiredTerms: [],
  complete: true,
  incompleteAt: [],
});
const viewField = (key: string) => {
  const f = index.get(key);
  if (!f) throw new Error(`no field ${key}`);
  return f;
};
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
interface Setup {
  moves: Array<[string, string]>;
  waits: Deferred[];
}
/** Draws the table: view columns Country, Phone, City (in that order) and the type's stock note, which the records hold. */
function setup(opts: { moveColumn?: boolean } = {}): Setup {
  const s: Setup = { moves: [], waits: [] };
  const moveColumn: TableEditing["moveColumn"] = (id, dir) => {
    s.moves.push([id, dir]);
    let resolve!: () => void;
    let reject!: (e: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    s.waits.push({ promise, resolve, reject });
    return promise;
  };
  const table = buildTable({
    fields,
    records: few,
    nameOf: (r) => r.facts["label"] ?? "",
    viewOwnsColumns: true,
    viewFields: [viewField("a:country"), viewField("a:phone"), viewField("a:city")],
  });
  render(
    <RecordTable
      table={table}
      onOpenRow={() => undefined}
      narrow={false}
      label="Garment stock lines"
      editing={{ write: async () => undefined, ...(opts.moveColumn === false ? {} : { moveColumn }) }}
    />,
  );
  return s;
}
const flush = () => act(async () => { await Promise.resolve(); });
const menuButton = (label: string) => screen.getByLabelText(`Column options for ${label}`);
const openMenu = (label: string) => fireEvent.click(menuButton(label));
const item = (name: string) => screen.getByRole("menuitem", { name }) as HTMLButtonElement;

describe("RecordTable moveColumn (since 0.8.0)", () => {
  test("M1 the menu button is on view columns only", () => {
    setup();
    expect(screen.getAllByTestId("column-menu").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Column options for Country",
      "Column options for Phone",
      "Column options for City",
    ]);
    expect(screen.queryByLabelText("Column options for stock note")).toBeNull();
    expect(screen.queryByLabelText("Column options for Name")).toBeNull();
  });

  test("M2 Move left is disabled on the first view column and Move right on the last", () => {
    setup();
    openMenu("Country");
    expect(item("Move left").disabled).toBe(true);
    expect(item("Move right").disabled).toBe(false);
    cleanup();
    setup();
    openMenu("City");
    expect(item("Move left").disabled).toBe(false);
    expect(item("Move right").disabled).toBe(true);
    cleanup();
    setup();
    openMenu("Phone");
    expect(item("Move left").disabled).toBe(false);
    expect(item("Move right").disabled).toBe(false);
  });

  test("M3 choosing Move right calls moveColumn once with the column and the direction", async () => {
    const s = setup();
    openMenu("Country");
    fireEvent.click(item("Move right"));
    fireEvent.click(item("Move right"));
    expect(s.moves).toEqual([["a:country", "right"]]);
    await act(async () => s.waits[0]?.resolve());
    expect(screen.queryByRole("menu")).toBeNull();
  });

  test("M4 while the move is pending both entries are disabled", async () => {
    const s = setup();
    openMenu("Phone");
    fireEvent.click(item("Move left"));
    expect(item("Move left").disabled).toBe(true);
    expect(item("Move right").disabled).toBe(true);
    fireEvent.click(item("Move right"));
    expect(s.moves).toEqual([["a:phone", "left"]]);
    await act(async () => s.waits[0]?.resolve());
  });

  test("M5 a rejection shows its message in an alert near the header", async () => {
    const s = setup();
    openMenu("Phone");
    fireEvent.click(item("Move left"));
    await act(async () => s.waits[0]?.reject(new Error("The view could not be saved")));
    await flush();
    const alert = screen.getByTestId("column-move-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain("The view could not be saved");
  });

  test("M9 after a rejection a later successful move clears the error and closes the menu", async () => {
    const s = setup();
    openMenu("Phone");
    fireEvent.click(item("Move left"));
    await act(async () => s.waits[0]?.reject(new Error("The columns were changed elsewhere")));
    await flush();
    expect(screen.getByTestId("column-move-error")).toBeTruthy();
    fireEvent.click(item("Move right"));
    await act(async () => s.waits[1]?.resolve());
    await flush();
    expect(screen.queryByTestId("column-move-error")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  test("M10 a rejection, then closing and reopening the menu, shows no error", async () => {
    const s = setup();
    openMenu("Phone");
    fireEvent.click(item("Move left"));
    await act(async () => s.waits[0]?.reject(new Error("The columns were changed elsewhere")));
    await flush();
    expect(screen.getByTestId("column-move-error")).toBeTruthy();
    fireEvent.click(screen.getAllByRole("button", { name: "Column options for Phone" })[0] as HTMLElement);
    expect(screen.queryByRole("menu")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: "Column options for Phone" })[0] as HTMLElement);
    expect(screen.getByRole("menu")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("M6 Escape closes the menu without a call", () => {
    const s = setup();
    openMenu("Phone");
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.keyDown(item("Move left"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(s.moves).toEqual([]);
    openMenu("Phone");
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(s.moves).toEqual([]);
  });

  test("M7 keys pressed in the menu do not move the grid's selection", () => {
    setup();
    const cell = document.querySelector('[data-row-id="r1"] [data-column-id="a:altText"]') as HTMLElement;
    fireEvent.click(cell);
    expect(cell.getAttribute("aria-selected")).toBe("true");
    openMenu("Phone");
    const menu = screen.getByRole("menu");
    for (const key of ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", " ", "Home", "Tab"]) fireEvent.keyDown(within(menu).getAllByRole("menuitem")[0] as HTMLElement, { key });
    expect(cell.getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll('[aria-selected="true"][data-column-id]')).toHaveLength(1);
  });

  test("M8 with no moveColumn there is no menu", () => {
    setup({ moveColumn: false });
    expect(screen.queryAllByTestId("column-menu")).toHaveLength(0);
  });

  test("M11 opening another column's menu closes the first one and its error", async () => {
    const s = setup();
    openMenu("Phone");
    fireEvent.click(item("Move left"));
    await act(async () => s.waits[0]?.reject(new Error("The columns were changed elsewhere")));
    await flush();
    expect(screen.getByRole("alert")).toBeTruthy();
    openMenu("City");
    expect(screen.getAllByRole("menu")).toHaveLength(1);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(item("Move left"));
    await act(async () => s.waits[1]?.resolve());
    await flush();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  test("M12 only one menu exists at any time", () => {
    setup();
    for (const label of ["Country", "Phone", "City", "Phone"]) {
      openMenu(label);
      expect(screen.getAllByRole("menu")).toHaveLength(1);
    }
  });
});
