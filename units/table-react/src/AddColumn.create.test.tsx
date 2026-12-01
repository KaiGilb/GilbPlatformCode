// Spec: GilbApp table view step 4.5, batch A1: AddColumnHost.create, the panel's offer to make a NEW field when none found fits.
// REAL: AddColumnHeader. The HOST is a stand-in: search, add and create.run are functions of this test.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { AddColumnHeader, type AddColumnCreate, type AddColumnHost, type ColumnCandidate } from "./AddColumn";

const COUNTRY: ColumnCandidate = { term: "https://m.example.test/base/t/Country", label: "Country", status: "Suggested" };
const SHARED = "A new field's name and meaning are shared: everyone on GilbPlatform can see and use them. Do not put private words in them.";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

type Deferred = { promise: Promise<void>; resolve: () => void; reject: (e: Error) => void };
function deferred(): Deferred {
  let resolve!: () => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface S {
  adds: ColumnCandidate[];
  runs: { label: string; meaning: string }[];
  waits: Deferred[];
}
function setup(opts: { candidates?: ColumnCandidate[]; create?: Partial<AddColumnCreate> | null } = {}): S {
  vi.useFakeTimers();
  const s: S = { adds: [], runs: [], waits: [] };
  const host: AddColumnHost = {
    search: async () => ({ candidates: opts.candidates ?? [] }),
    add: async (c) => {
      s.adds.push(c);
    },
    ...(opts.create === null
      ? {}
      : {
          create: {
            run: (input: { label: string; meaning: string }) => {
              s.runs.push(input);
              const d = deferred();
              s.waits.push(d);
              return d.promise;
            },
            ...(opts.create ?? {}),
          },
        }),
  };
  render(<AddColumnHeader addColumn={host} colIndex={1} />);
  return s;
}
const finder = () => screen.getByLabelText("Find a field") as HTMLInputElement;
const pause = (ms = 250) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
async function search(q: string) {
  fireEvent.click(screen.getByTestId("table-add-column"));
  fireEvent.change(finder(), { target: { value: q } });
  await pause();
  await act(async () => { await Promise.resolve(); });
}
const newBtn = () => screen.getByTestId("add-column-new") as HTMLButtonElement;
const nameIn = () => screen.getByTestId("add-column-new-name") as HTMLInputElement;
const meaningIn = () => screen.getByTestId("add-column-new-meaning") as HTMLInputElement;
const submit = () => screen.getByTestId("add-column-new-submit") as HTMLButtonElement;
async function toForm(q = "Marital status") {
  const s = setup();
  await search(q);
  fireEvent.click(newBtn());
  return s;
}
const fill = (name: string, meaning: string) => {
  fireEvent.change(nameIn(), { target: { value: name } });
  fireEvent.change(meaningIn(), { target: { value: meaning } });
};
const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("table-react: the field picker offers a new field (AddColumnHost.create)", () => {
  test("C1 no create: the old line, no button", async () => {
    setup({ create: null });
    await search("Marital status");
    expect(screen.getByTestId("add-column-none").textContent).toBe("No live field is named “Marital status”. New names come with a later step.");
    expect(screen.queryByTestId("add-column-new")).toBeNull();
  });

  test("C2 create present, empty result: the line ends after the name; the button offers the name", async () => {
    setup();
    await search("Marital status");
    expect(screen.getByTestId("add-column-none").textContent).toBe("No live field is named “Marital status”.");
    expect(newBtn().textContent).toBe("Make “Marital status” a new field…");
    expect(newBtn().getAttribute("role")).toBeNull();
  });

  test("C3 non-empty result: the wording differs; arrows and Enter still pick, never create", async () => {
    const s = setup({ candidates: [COUNTRY] });
    await search("Marital status");
    expect(newBtn().textContent).toBe("None of these? Make “Marital status” a new field…");
    fireEvent.keyDown(finder(), { key: "ArrowDown" });
    fireEvent.keyDown(finder(), { key: "Enter" });
    await settle();
    expect(s.adds).toEqual([COUNTRY]);
    expect(s.runs).toEqual([]);
  });

  test("C3b no button while searching, after a failed search, or before a search", async () => {
    vi.useFakeTimers();
    const d = deferred();
    render(
      <AddColumnHeader
        colIndex={1}
        addColumn={{ search: () => d.promise.then(() => { throw new Error("down"); }), add: async () => undefined, create: { run: async () => undefined } }}
      />,
    );
    fireEvent.click(screen.getByTestId("table-add-column"));
    expect(screen.queryByTestId("add-column-new")).toBeNull();
    fireEvent.change(finder(), { target: { value: "Marital" } });
    await pause();
    expect(screen.queryByTestId("add-column-new")).toBeNull();
    d.resolve();
    await settle();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByTestId("add-column-new")).toBeNull();
  });

  test("C4 the form: shared line, prefilled name, focus on the meaning, no search box", async () => {
    await toForm();
    expect(screen.getByTestId("add-column-new-form")).toBeTruthy();
    expect(screen.getByTestId("add-column-new-shared").textContent).toBe(SHARED);
    expect(nameIn().value).toBe("Marital status");
    expect(nameIn().getAttribute("aria-label")).toBe("New field name");
    expect(meaningIn().getAttribute("aria-label")).toBe("What it means");
    expect(meaningIn().placeholder).toBe("e.g. Whether a person is single, married, divorced or widowed");
    expect(meaningIn().value).toBe("");
    expect(document.activeElement).toBe(meaningIn());
    expect(screen.queryByLabelText("Find a field")).toBeNull();
    expect(submit().textContent).toBe("Make field");
    expect(screen.getByTestId("add-column-new-back").textContent).toBe("Back");
  });

  test("C5 rename and submit: run once with the cleaned name and trimmed meaning", async () => {
    const s = await toForm();
    fill("  Civil status ", "Single, married or widowed");
    fireEvent.click(submit());
    expect(s.runs).toEqual([{ label: "Civil status", meaning: "Single, married or widowed" }]);
  });

  test("C6 a double click and a double Enter call run once", async () => {
    const s = await toForm();
    fill("Civil status", "Single or married");
    fireEvent.click(submit());
    fireEvent.click(submit());
    expect(s.runs.length).toBe(1);
    cleanup();
    const s2 = await toForm();
    fill("Civil status", "Single or married");
    fireEvent.keyDown(meaningIn(), { key: "Enter" });
    fireEvent.keyDown(meaningIn(), { key: "Enter" });
    expect(s2.runs.length).toBe(1);
  });

  test("C7 validity: the first failing reason, submit off, Enter does nothing", async () => {
    const s = await toForm();
    const why = () => screen.getByTestId("add-column-new-why").textContent;
    expect(submit().disabled).toBe(true);
    expect(why()).toBe("Say in one line what it means.");
    fireEvent.keyDown(meaningIn(), { key: "Enter" });
    expect(s.runs).toEqual([]);
    fill("​‍", "ok");
    expect(why()).toBe("Give the field a name.");
    fill("x".repeat(81), "ok");
    expect(why()).toBe("The name can be at most 80 characters.");
    fill("x".repeat(80), "y".repeat(201));
    expect(why()).toBe("The meaning can be at most 200 characters.");
    expect(submit().disabled).toBe(true);
    fill("x".repeat(80), "y".repeat(200));
    expect(submit().disabled).toBe(false);
    expect(screen.queryByTestId("add-column-new-why")).toBeNull();
  });

  test("C8 a rejection is shown, texts kept, a second submit runs again and clears it", async () => {
    const s = await toForm();
    fill("Civil status", "Single or married");
    fireEvent.click(submit());
    expect(screen.getByTestId("add-column-new-working").textContent).toBe("Making “Civil status”… This can take a minute.");
    expect(screen.getByTestId("add-column-new-working").getAttribute("role")).toBe("status");
    expect(nameIn().disabled).toBe(true);
    expect(meaningIn().disabled).toBe(true);
    expect((screen.getByTestId("add-column-new-back") as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { s.waits[0]?.reject(new Error("Quota reached")); });
    const err = screen.getByTestId("add-column-new-error");
    expect(err.textContent).toBe("Quota reached");
    expect(err.getAttribute("role")).toBe("alert");
    expect(nameIn().value).toBe("Civil status");
    expect(meaningIn().value).toBe("Single or married");
    expect(nameIn().disabled).toBe(false);
    expect(document.activeElement).toBe(nameIn());
    fireEvent.click(submit());
    expect(s.runs.length).toBe(2);
    expect(screen.queryByTestId("add-column-new-error")).toBeNull();
  });

  test("C9 a resolve closes the panel and focuses the plus button", async () => {
    const s = await toForm();
    fill("Civil status", "Single or married");
    fireEvent.click(submit());
    await act(async () => { s.waits[0]?.resolve(); });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("table-add-column"));
  });

  test("C10 a disabledReason turns the button off and says why", async () => {
    setup({ create: { disabledReason: "Needs the AI assistant." } });
    await search("Marital status");
    expect(newBtn().disabled).toBe(true);
    expect(screen.getByTestId("add-column-new-off").textContent).toBe("Needs the AI assistant.");
    fireEvent.click(newBtn());
    expect(screen.queryByTestId("add-column-new-form")).toBeNull();
  });

  test("C11 hostile words stay text", async () => {
    const hostile = "<img src=x onerror=alert(1)>";
    setup();
    await search(hostile);
    expect(screen.getByTestId("add-column-panel").querySelector("img")).toBeNull();
    expect(newBtn().textContent).toBe("Make “" + hostile + "” a new field…");
    fireEvent.click(newBtn());
    expect(screen.getByTestId("add-column-panel").querySelector("img")).toBeNull();
    expect(nameIn().value).toBe(hostile);
  });

  test("C12 Back returns to the search with the query and results kept, focus on the search box", async () => {
    setup({ candidates: [COUNTRY] });
    await search("Marital status");
    fireEvent.click(newBtn());
    fireEvent.click(screen.getByTestId("add-column-new-back"));
    expect(screen.queryByTestId("add-column-new-form")).toBeNull();
    expect(finder().value).toBe("Marital status");
    expect(screen.getAllByTestId("add-column-option").length).toBe(1);
    expect(document.activeElement).toBe(finder());
  });

  test("C15 each box has a visible label; the meaning is not a value; the placeholder is exact", async () => {
    await toForm();
    const nl = screen.getByTestId("add-column-new-name-label") as HTMLLabelElement;
    const ml = screen.getByTestId("add-column-new-meaning-label") as HTMLLabelElement;
    expect(nl.textContent).toBe("Field name");
    expect(ml.textContent).toBe("What the field means (one line — not a value)");
    expect(nl.htmlFor).toBe(nameIn().id);
    expect(ml.htmlFor).toBe(meaningIn().id);
    expect(nameIn().getAttribute("aria-label")).toBe("New field name");
    expect(meaningIn().getAttribute("aria-label")).toBe("What it means");
    expect(meaningIn().placeholder).toBe("e.g. Whether a person is single, married, divorced or widowed");
  });

  test("C13 Escape during a run closes the panel; the later settle touches nothing", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = await toForm();
    fill("Civil status", "Single or married");
    fireEvent.click(submit());
    fireEvent.keyDown(nameIn(), { key: "Escape" });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    await act(async () => { s.waits[0]?.resolve(); });
    expect(screen.queryByTestId("add-column-panel")).toBeNull();
    expect(err).not.toHaveBeenCalled();
    cleanup();
    const s2 = await toForm();
    fill("Civil status", "Single or married");
    fireEvent.click(submit());
    cleanup();
    await act(async () => { s2.waits[0]?.reject(new Error("late")); });
    expect(err).not.toHaveBeenCalled();
  });

  test("C13b a stale settle never touches a newer form", async () => {
    const s = await toForm();
    fill("Civil status", "Single or married");
    fireEvent.click(submit());
    fireEvent.keyDown(nameIn(), { key: "Escape" });
    await search("Marital status");
    fireEvent.click(newBtn());
    fill("Other", "Another");
    await act(async () => { s.waits[0]?.reject(new Error("old")); });
    expect(screen.queryByTestId("add-column-new-error")).toBeNull();
    expect(nameIn().disabled).toBe(false);
    expect(nameIn().value).toBe("Other");
  });
});
