// Spec: table view step 4.2 (2026-11-26), "Phone list cell typeable": a field of several text values (a:phone is multi on the live
// master) is typed as one line in the card's list form, with a live hint line of its entries. The table hands the host the RAW text
// (the host's store reads it by the same rule); the commit path is the text editor's. A multi LINK field stays read-only.
//
// REAL: `RecordTable` with `editing`, its editor and table-core's rules. The HOST is a stand-in (as in RecordTable.editing.test.tsx):
// `write` and `saves.commit` are functions of this test. jsdom lays nothing out: real keys are the app's browser proof.
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import type { BaseRecord } from "@kaigilb/gilbplatformcode-base-record";
import { buildTable, READ_ONLY_REASON, type CellValue } from "@kaigilb/gilbplatformcode-table-core";
import { fieldsOfType, type FieldDeclarations } from "@kaigilb/gilbplatformcode-type-fields";
import { RecordTable } from "./RecordTable";
import type { CellWriteRequest, HostCellSaves } from "./cellSaves";

const MASTER = "https://ontology.platform.example.test";
const VAULT = "https://vault.example.test";
const TYPE = `${MASTER}/base/t/GarmentStockLine`;
const term = (name: string, binding: string, label: string, encoding: string, cardinality: string) => ({
  "@id": `${MASTER}/base/t/${name}`,
  "a:predicateAttribute": binding,
  "a:label": label,
  "a:encoding": encoding,
  "a:cardinality": cardinality,
  "a:fieldOf": { "@id": TYPE },
});
const declarations: FieldDeclarations = {
  origin: MASTER,
  fieldTerms: [
    term("AltText", "a:altText", "stock note", "inline-literal:text", "single"),
    term("Phone", "a:phone", "phone", "inline-literal:text", "multi"),
    term("ApprovedPostPicture", "a:approvedPostPicture", "approved post picture", "reference", "multi"),
  ],
  requiredTerms: [],
  complete: true,
  incompleteAt: [],
};
const fields = fieldsOfType(declarations, "GarmentStockLine");
const record = (id: string, name: string, served: Record<string, unknown>): BaseRecord => ({
  id,
  entityUri: `${VAULT}/base/e/${id}`,
  typeUri: TYPE,
  facts: { label: name },
  opaqueFacts: [],
  etag: null,
  served: { facts: { label: name, ...served }, context: null, etag: null },
});
const START = [
  record("r1", "Parka", { altText: "warm", phone: ["111", "222"], approvedPostPicture: [{ "@id": `${VAULT}/base/e/p1` }, { "@id": `${VAULT}/base/e/p2` }] }),
  record("r2", "Knit", { phone: "555" }),
  record("r3", "Boots", {}),
];

let asked: CellWriteRequest[] = [];
let hostSet: (fn: (prev: BaseRecord[]) => BaseRecord[]) => void = () => undefined;
const bare = (writeKey: string) => writeKey.replace(/^a:/, "");
const store = (rowId: string, key: string, value: CellValue | null) =>
  act(() =>
    hostSet((prev) =>
      prev.map((r) => {
        if (r.id !== rowId || !r.served) return r;
        const facts: Record<string, unknown> = { ...r.served.facts };
        if (value === null) delete facts[key];
        else facts[key] = value;
        return { ...r, served: { ...r.served, facts } };
      }),
    ),
  );

/** The host that owns the writes of the non-host mode: `write`. */
function Host({ start = START }: { start?: BaseRecord[] }) {
  const [records, setRecords] = useState(start);
  hostSet = setRecords;
  const table = buildTable({ fields, records, nameOf: (r) => r.facts["label"] ?? "" });
  return (
    <RecordTable
      table={table}
      onOpenRow={() => undefined}
      label="Garment stock lines"
      editing={{
        locale: "en-US",
        write: async (request) => {
          asked.push(request);
          store(request.rowId, bare(request.plan.writeKey), request.value);
        },
      }}
    />
  );
}
/** The host that owns the saves: `saves.commit` is its act. */
let committed: { rowId: string; columnId: string; value: CellValue | null; base: CellValue | null | undefined }[] = [];
function HostOwned() {
  const table = buildTable({ fields, records: START, nameOf: (r) => r.facts["label"] ?? "" });
  const saves: HostCellSaves = {
    views: new Map(),
    commit: (c) => committed.push({ rowId: c.rowId, columnId: c.columnId, value: c.value, base: c.base }),
    retry: () => undefined,
    retryAll: () => undefined,
    keepMine: () => undefined,
    useTheirs: () => undefined,
    drop: () => undefined,
  };
  return <RecordTable table={table} onOpenRow={() => undefined} label="Garment stock lines" editing={{ locale: "en-US", saves }} />;
}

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
  asked = [];
  committed = [];
});

const rowEl = (id: string) => document.querySelector(`[data-row-id="${id}"]`) as HTMLElement;
const cellEl = (id: string, column: string) => rowEl(id).querySelector(`[data-column-id="a:${column}"]`) as HTMLElement;
const editor = () => screen.getByTestId("record-table-editor") as HTMLInputElement;
const hasEditor = () => screen.queryByTestId("record-table-editor") !== null;
const hint = () => screen.getByTestId("cell-list-hint");
const go = (id: string, column: string) => {
  fireEvent.click(cellEl(id, column));
  act(() => rowEl(id).focus());
};
const key = (id: string, k: string) => fireEvent.keyDown(rowEl(id), { key: k });
const type = (text: string) => fireEvent.change(editor(), { target: { value: text } });
const status = () => screen.getByTestId("record-table-cell-status").textContent ?? "";
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const open = (id = "r1") => {
  go(id, "phone");
  key(id, "Enter");
};

describe("table-react: a list cell is typeable (step 4.2)", () => {
  test("E1 the multi cell is editable and opens an input holding the card's list text", () => {
    render(<Host />);
    open();
    expect(hasEditor()).toBe(true);
    expect(editor().tagName).toBe("INPUT");
    expect(editor().value).toBe("111, 222");
    expect(screen.getByTestId("record-table-editor").closest("[data-editor-kind]")?.getAttribute("data-editor-kind")).toBe("list");
  });

  test("E1b one value and no value open as that value and as nothing", () => {
    render(<Host />);
    open("r2");
    expect(editor().value).toBe("555");
    key("r2", "Escape");
    fireEvent.keyDown(editor(), { key: "Escape" });
    open("r3");
    expect(editor().value).toBe("");
    expect(hint().textContent).toBe("No entries");
  });

  test("E1c the read view of the multi cell is unchanged: the first value and +N", () => {
    render(<Host />);
    expect(cellEl("r1", "phone").textContent).toBe("111+1");
  });

  test("E2 the hint counts entries and follows the typing", () => {
    render(<Host />);
    open();
    expect(hint().textContent).toBe("2 entries: 111 · 222");
    type("111, 222, 333");
    expect(hint().textContent).toBe("3 entries: 111 · 222 · 333");
    type("111");
    expect(hint().textContent).toBe("1 entry: 111");
    type("");
    expect(hint().textContent).toBe("No entries");
  });

  test("E3 Enter commits once, with the raw text, through the host's write", async () => {
    render(<Host />);
    open();
    type("111, 222, 333");
    fireEvent.keyDown(editor(), { key: "Enter" });
    await settle();
    expect(asked.map((a) => [a.rowId, a.plan.writeKey, a.value])).toEqual([["r1", "a:phone", "111, 222, 333"]]);
    expect(hasEditor()).toBe(false);
  });

  test("E3b through a host that owns the saves, Enter hands over the raw text once", () => {
    render(<HostOwned />);
    open();
    type("111, 222, 333");
    fireEvent.keyDown(editor(), { key: "Enter" });
    expect(committed).toEqual([{ rowId: "r1", columnId: "a:phone", value: "111, 222, 333", base: "111, 222" }]);
  });

  test("E3c a box opened and left as it was writes nothing", async () => {
    render(<Host />);
    open();
    fireEvent.keyDown(editor(), { key: "Enter" });
    await settle();
    expect(asked).toEqual([]);
  });

  test("E4 an entry with a comma, typed in quotes, is one entry", () => {
    render(<Host />);
    open();
    type('"Smith, John", x');
    expect(hint().textContent).toBe("2 entries: Smith, John · x");
  });

  test("E4b a quote still open does not break the hint", () => {
    render(<Host />);
    open();
    expect(() => type('"Smith, Jo')).not.toThrow();
    expect(hint().textContent).toBe("Not a list yet: A quoted entry must end with a quote.");
  });

  test("E5 clearing the input and Enter commits no value (null)", async () => {
    render(<Host />);
    open();
    type("");
    fireEvent.keyDown(editor(), { key: "Enter" });
    await settle();
    expect(asked.map((a) => a.value)).toEqual([null]);
  });

  test("E6 Escape cancels with no commit", async () => {
    render(<Host />);
    open();
    type("changed");
    fireEvent.keyDown(editor(), { key: "Escape" });
    await settle();
    expect(hasEditor()).toBe(false);
    expect(asked).toEqual([]);
  });

  test("E7 a hostile entry is shown as text in the hint, never as markup", () => {
    render(<Host />);
    open();
    type("<img src=x onerror=alert(1)>, b");
    expect(hint().textContent).toBe("2 entries: <img src=x onerror=alert(1)> · b");
    expect(hint().querySelector("img")).toBeNull();
    expect(document.querySelector("img")).toBeNull();
  });

  test("E8 a multi link column stays read-only with the link reason", () => {
    render(<Host />);
    go("r1", "approvedPostPicture");
    key("r1", "Enter");
    expect(hasEditor()).toBe(false);
    expect(status()).toContain(READ_ONLY_REASON.link);
  });

  test("E9 an unclosed quote and Enter does not commit; the editor stays open with the text and says why", async () => {
    render(<Host />);
    open();
    type('"abc');
    fireEvent.keyDown(editor(), { key: "Enter" });
    await settle();
    expect(asked).toEqual([]);
    expect(hasEditor()).toBe(true);
    expect((editor() as HTMLInputElement).value).toBe('"abc');
    expect(screen.queryByTestId("record-table-editor-why")).toBeNull();
    expect(hint().textContent).toBe("Not a list yet: A quoted entry must end with a quote.");
    expect(editor().getAttribute("aria-invalid")).toBe("true");
    expect(editor().getAttribute("aria-describedby")).toBe(hint().id);
    expect(hint().id).not.toBe("");
  });

  test("E10 the hint says the list is not readable yet instead of a count", () => {
    render(<Host />);
    open();
    type('"abc');
    expect(hint().textContent).toBe("Not a list yet: A quoted entry must end with a quote.");
  });

  test("E11 closing the quote and Enter commits the text", async () => {
    render(<Host />);
    open();
    type('"abc');
    fireEvent.keyDown(editor(), { key: "Enter" });
    await settle();
    type('"abc"');
    expect(hint().textContent).toBe("1 entry: abc");
    fireEvent.keyDown(editor(), { key: "Enter" });
    await settle();
    expect(asked.map((a) => a.value)).toEqual(['"abc"']);
  });
});
