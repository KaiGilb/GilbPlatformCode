import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { StyleStudio } from "./studio/index";

afterEach(cleanup);
const tab = (name: string) => screen.getByRole("tab", { name });
const preview = () => screen.getByTestId("gs-preview");
const v = (n: string) => preview().style.getPropertyValue(n).split(",")[0];

async function readSite(fonts: string[]) {
  render(<StyleStudio extractFromUrl={async () => ({ colors: ["#0b6e4f", "#e4572e", "#f7f3e8"], fonts })} />);
  fireEvent.click(tab("From website"));
  fireEvent.change(screen.getByLabelText("Website address"), { target: { value: "https://site.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Read styles" }));
  await screen.findByLabelText("Use #e4572e as accent");
}
const FIXTURE = ["proxima-n-w01-reg", "Playfair Display", "Helvetica", "Arial", "JetBrains Mono"];

describe("From website: Use these sets the fonts", () => {
  it("sets headings, body and code from the fonts found, and the palette as before", async () => {
    await readSite(FIXTURE);
    const accentBefore = preview().style.getPropertyValue("--accent");
    fireEvent.click(screen.getByLabelText(/I have the right/));
    fireEvent.click(screen.getByRole("button", { name: "Use these" }));
    expect(v("--serif")).toBe('"Playfair Display"');
    expect(v("--sans")).toBe('"Inter"');
    expect(v("--mono")).toBe('"JetBrains Mono"');
    expect(preview().style.getPropertyValue("--accent")).not.toBe(accentBefore);
    expect(preview().querySelectorAll(".gp-swatches span").length).toBe(3);
  });
  it("with no fonts found, Use these leaves the fonts unchanged", async () => {
    await readSite([]);
    const before = [v("--serif"), v("--sans"), v("--mono")];
    fireEvent.click(screen.getByLabelText(/I have the right/));
    fireEvent.click(screen.getByRole("button", { name: "Use these" }));
    expect([v("--serif"), v("--sans"), v("--mono")]).toEqual(before);
    expect(screen.queryByText(/Use these sets:/)).toBeNull();
  });
  it("names what Use these sets, exactly", async () => {
    await readSite(FIXTURE);
    expect(screen.getByText(/Use these sets:/).textContent).toBe(
      "Use these sets: Headings Playfair Display · Body Inter (same kind as proxima-n-w01-reg) · Code JetBrains Mono",
    );
  });
  it("the i4technology read sets Headings and Body only", async () => {
    await readSite(["proxima-n-w01-reg", "Playfair Display", "Helvetica", "Arial"]);
    expect(screen.getByText(/Use these sets:/).textContent).toBe("Use these sets: Headings Playfair Display · Body Inter (same kind as proxima-n-w01-reg)");
  });
  it("says why Use these is disabled, and stops when the box is ticked", async () => {
    await readSite(FIXTURE);
    const btn = screen.getByRole("button", { name: "Use these" });
    const why = screen.getByText('Tick "I have the right to use this brand" to use these.');
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.getAttribute("aria-describedby")).toBe(why.id);
    fireEvent.click(screen.getByLabelText(/I have the right/));
    expect(screen.queryByText(/Tick "I have the right/)).toBeNull();
    expect((btn as HTMLButtonElement).disabled).toBe(false);
    expect(btn.getAttribute("aria-describedby")).toBeNull();
  });
  it("an unbundled chip is a button that sets its role to the closest font", async () => {
    await readSite(["Times New Roman"]);
    fireEvent.click(screen.getByRole("button", { name: "Use Source Serif 4 (same kind as Times New Roman)" }));
    await waitFor(() => expect(v("--serif")).toBe('"Source Serif 4"'));
  });
});

describe("Font slots", () => {
  it("are Headings, Body, Code; Headings is pressed first and picks serif", () => {
    render(<StyleStudio />);
    fireEvent.click(tab("Fonts"));
    const slots = screen.getByRole("group", { name: "Choose a font for" });
    const btns = within(slots).getAllByRole("button");
    expect(btns.map((b) => b.firstChild!.textContent)).toEqual(["Headings", "Body", "Code"]);
    expect(btns.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false"]);
    fireEvent.click(document.querySelector<HTMLElement>('.gs-fontrow[data-font="Bebas Neue"]')!);
    expect(v("--serif")).toBe('"Bebas Neue"');
  });
});
