// ControlHonest batch 9: faults 21, 22, 79 and 108 of the style studio. Each test reads the words and the colours on screen.
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { paletteFromSeed } from "@kaigilb/gilbplatformcode-style-runtime";
import { StyleStudio } from "./studio/index";
import { studioSections } from "./studio/index";
import { validSheet } from "./fixtures";

afterEach(cleanup);
const tab = (name: string) => screen.getByRole("tab", { name });
const preview = () => screen.getByTestId("gs-preview");
const accent = () => preview().getAttribute("style") ?? "";
const v = (n: string) => preview().style.getPropertyValue(n).split(",")[0];

describe("fault 21: a Harmony asks before it replaces colours the person chose", () => {
  it("a palette chosen under Palettes is not replaced until the person says so", () => {
    render(<StyleStudio initial={validSheet()} />);
    const before = accent();
    fireEvent.click(tab("One colour"));
    fireEvent.click(screen.getByRole("radio", { name: "triadic" }));
    expect(accent()).toBe(before);
    expect(screen.getByRole("group", { name: "Replace your colours?" }).textContent).toContain("Palettes");
    fireEvent.click(screen.getByRole("button", { name: "Replace my colours" }));
    expect(accent()).not.toBe(before);
    expect(screen.queryByRole("group", { name: "Replace your colours?" })).toBeNull();
  });
  it("Keep my colours changes nothing and leaves the Harmony where it was", () => {
    render(<StyleStudio initial={validSheet()} />);
    const before = accent();
    fireEvent.click(tab("One colour"));
    const was = (screen.getByRole("radio", { name: "analogous" }) as HTMLInputElement).checked;
    fireEvent.click(screen.getByRole("radio", { name: "split" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep my colours" }));
    expect(accent()).toBe(before);
    expect((screen.getByRole("radio", { name: "analogous" }) as HTMLInputElement).checked).toBe(was);
    expect((screen.getByRole("radio", { name: "split" }) as HTMLInputElement).checked).toBe(false);
    expect(screen.queryByRole("group", { name: "Replace your colours?" })).toBeNull();
  });
  it("names where hand typed colours and a website's colours came from", () => {
    const manual = { ...validSheet(), paletteSource: { kind: "manual" as const } };
    const { unmount } = render(<StyleStudio initial={manual} />);
    fireEvent.click(tab("One colour"));
    fireEvent.click(screen.getByRole("radio", { name: "mono" }));
    expect(screen.getByRole("group", { name: "Replace your colours?" }).textContent).toContain("Many colours");
    unmount();
    const url = { ...validSheet(), paletteSource: { kind: "url" as const, url: "https://site.test", readAt: "2026-11-11T10:00:00Z" } };
    render(<StyleStudio initial={url} />);
    fireEvent.click(tab("One colour"));
    fireEvent.click(screen.getByRole("radio", { name: "mono" }));
    expect(screen.getByRole("group", { name: "Replace your colours?" }).textContent).toContain("From website");
  });
  it("colours that already came from One colour change at once, as before", () => {
    render(<StyleStudio />);
    fireEvent.click(tab("One colour"));
    fireEvent.change(screen.getByLabelText("Hex colour"), { target: { value: "#e11d48" } });
    fireEvent.click(screen.getByRole("radio", { name: "triadic" }));
    expect(screen.queryByRole("group", { name: "Replace your colours?" })).toBeNull();
    expect(preview().style.getPropertyValue("--accent")).toBe(paletteFromSeed("#e11d48", { mode: "light", harmony: "triadic" }).accent);
  });
});

describe("fault 21b: the hex box and the colour picker ask once, too", () => {
  const group = () => screen.queryByRole("group", { name: "Replace your colours?" });
  const hex = () => screen.getByLabelText("Hex colour") as HTMLInputElement;
  const open = () => {
    render(<StyleStudio initial={validSheet()} />);
    fireEvent.click(tab("One colour"));
  };
  it("a typed colour waits for the question, and Keep gives the old value back in the box", () => {
    open();
    const before = accent();
    const old = hex().value;
    fireEvent.change(hex(), { target: { value: "#e11d48" } });
    expect(accent()).toBe(before);
    expect(group()!.textContent).toContain("Palettes");
    fireEvent.click(screen.getByRole("button", { name: "Keep my colours" }));
    expect(accent()).toBe(before);
    expect(hex().value).toBe(old);
    expect((screen.getByLabelText("Pick a colour") as HTMLInputElement).value).toBe(old);
    expect(group()).toBeNull();
  });
  it("the colour picker asks the same question", () => {
    open();
    const before = accent();
    fireEvent.change(screen.getByLabelText("Pick a colour"), { target: { value: "#2244aa" } });
    expect(accent()).toBe(before);
    expect(group()).not.toBeNull();
  });
  it("Replace builds the colours from the latest colour, and then nothing asks again while the person drags or types", () => {
    open();
    fireEvent.change(hex(), { target: { value: "#e11d48" } });
    fireEvent.change(screen.getByLabelText("Pick a colour"), { target: { value: "#2244aa" } });
    fireEvent.click(screen.getByRole("button", { name: "Replace my colours" }));
    expect(preview().style.getPropertyValue("--accent")).toBe(paletteFromSeed("#2244aa", { mode: "light", harmony: "analogous" }).accent);
    fireEvent.change(screen.getByLabelText("Pick a colour"), { target: { value: "#118844" } });
    fireEvent.change(hex(), { target: { value: "#aa1188" } });
    expect(group()).toBeNull();
    expect(preview().style.getPropertyValue("--accent")).toBe(paletteFromSeed("#aa1188", { mode: "light", harmony: "analogous" }).accent);
    fireEvent.click(screen.getByRole("radio", { name: "triadic" }));
    expect(group()).toBeNull();
  });
  it("a half typed colour asks nothing", () => {
    open();
    fireEvent.change(hex(), { target: { value: "#e11" } });
    expect(group()).toBeNull();
  });
});

async function readSite(fonts: string[]) {
  render(<StyleStudio extractFromUrl={async () => ({ colors: ["#0b6e4f", "#e4572e", "#f7f3e8"], fonts })} />);
  fireEvent.click(tab("From website"));
  fireEvent.change(screen.getByLabelText("Website address"), { target: { value: "https://site.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Read styles" }));
  await screen.findByLabelText("Use #e4572e as accent");
}

describe("fault 22: the fonts are the studio's own", () => {
  it("says so beside the Use buttons for fonts, and the buttons need no tick", async () => {
    await readSite(["Times New Roman"]);
    expect(screen.getByText("Each font button sets a font from this studio's own list at once. It does not need the tick below.")).toBeTruthy();
    expect((screen.getByLabelText(/I have the right/) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^Use Source Serif 4/ }));
    await waitFor(() => expect(v("--serif")).toBe('"Source Serif 4"'));
  });
  it("says nothing about fonts when the site showed none", async () => {
    await readSite([]);
    expect(screen.queryByText(/from this studio's own list/)).toBeNull();
  });
});

describe("fault 79: Use X for Y does not claim a look-alike", () => {
  it("the button says which font it sets instead, with no claim of nearness or of a sure kind", async () => {
    await readSite(["Times New Roman"]);
    const b = screen.getByRole("button", { name: "Use Source Serif 4 instead of Times New Roman" });
    expect(b.getAttribute("title")).toBe("This studio does not have Times New Roman. Source Serif 4 is a serif font from its list and may look different.");
    expect(screen.queryByText(/closest/i)).toBeNull();
  });
  it("Use these says instead of, never closest", async () => {
    await readSite(["proxima-n-w01-reg", "Playfair Display"]);
    const line = screen.getByText(/Use these sets:/).textContent!;
    expect(line).toBe("Use these sets: Headings Playfair Display · Body Inter (instead of proxima-n-w01-reg)");
    expect(line).not.toMatch(/closest/i);
  });
});

describe("fault 108: one name for the last section in both studios", () => {
  it("the tab of the whole studio and the section of the embedded one are both Check & export", () => {
    render(<StyleStudio />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent).at(-1)).toBe("Check & export");
    expect(studioSections({ includeWada: true, website: true }).at(-1)!.label).toBe("Check & export");
    expect(screen.queryByRole("tab", { name: "Save & export" })).toBeNull();
  });
});

describe("the studio's own Copy of the sheet address", () => {
  const IDS = { sheet: { id: "https://h.test/base/e/sheet1", etag: '"1"' }, palette: { id: "https://h.test/base/e/p1", etag: '"1"' }, brandKit: { id: "https://h.test/base/e/b1", etag: '"1"' } };
  const vault = { vaultBase: "https://h.test/base", vaultId: "v", publicGrantee: "https://h.test/base/t/G", auth: async () => ({}) };
  const copyBtn = () => screen.getByTestId("gs-sheet-url").querySelector("button")!;
  const clipboard = (writeText: ((t: string) => Promise<void>) | undefined) =>
    Object.defineProperty(navigator, "clipboard", { value: writeText ? { writeText } : undefined, configurable: true });
  const open = () => {
    render(<StyleStudio vault={vault} savedIds={IDS as never} />);
    fireEvent.click(tab("Check & export"));
  };
  afterEach(() => vi.useRealTimers());

  it("says Copied only after the computer took it, and goes back to Copy after 2 seconds", async () => {
    vi.useFakeTimers();
    let done!: () => void;
    const writeText = vi.fn(() => new Promise<void>((r) => (done = r)));
    clipboard(writeText);
    open();
    fireEvent.click(copyBtn());
    expect(writeText).toHaveBeenCalledWith(IDS.sheet.id);
    expect(copyBtn().textContent).toBe("Copy");
    await act(async () => done());
    expect(copyBtn().textContent).toBe("Copied");
    await act(async () => void vi.advanceTimersByTime(2100));
    expect(copyBtn().textContent).toBe("Copy");
  });
  it("says in a few words when the copy is refused, and stays Copy", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    open();
    await act(async () => void fireEvent.click(copyBtn()));
    expect(copyBtn().textContent).toBe("Copy");
    expect(screen.getByTestId("gs-sheet-url").textContent).toContain("Not copied. Select the text and copy it yourself.");
  });
  it("says the same when there is no clipboard", async () => {
    clipboard(undefined);
    open();
    await act(async () => void fireEvent.click(copyBtn()));
    expect(screen.getByTestId("gs-sheet-url").textContent).toContain("Not copied. Select the text and copy it yourself.");
  });
  it("a later good copy clears the line", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    open();
    await act(async () => void fireEvent.click(copyBtn()));
    clipboard(() => Promise.resolve());
    await act(async () => void fireEvent.click(copyBtn()));
    expect(screen.getByTestId("gs-sheet-url").textContent).not.toContain("Not copied");
    expect(copyBtn().textContent).toBe("Copied");
  });
});
