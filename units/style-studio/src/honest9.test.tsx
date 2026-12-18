// ControlHonest batch 9: faults 21, 22, 79 and 108 of the style studio. Each test reads the words and the colours on screen.
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
    expect(screen.getByText("These fonts come from this studio's own list, so you do not need the right to use a brand to use them.")).toBeTruthy();
    expect((screen.getByLabelText(/I have the right/) as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /^Use Source Serif 4/ }));
    await waitFor(() => expect(v("--serif")).toBe('"Source Serif 4"'));
  });
  it("says nothing about fonts when the site showed none", async () => {
    await readSite([]);
    expect(screen.queryByText(/come from this studio's own list/)).toBeNull();
  });
});

describe("fault 79: Use X for Y does not claim a look-alike", () => {
  it("the button says it is a font of the same kind, with no claim of nearness", async () => {
    await readSite(["Times New Roman"]);
    const b = screen.getByRole("button", { name: "Use Source Serif 4 (same kind as Times New Roman)" });
    expect(b.getAttribute("title")).toBe("Not a look-alike: a serif font from this studio's list.");
    expect(screen.queryByText(/closest/i)).toBeNull();
  });
  it("Use these names the same kind, never closest", async () => {
    await readSite(["proxima-n-w01-reg", "Playfair Display"]);
    const line = screen.getByText(/Use these sets:/).textContent!;
    expect(line).toBe("Use these sets: Headings Playfair Display · Body Inter (same kind as proxima-n-w01-reg)");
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
