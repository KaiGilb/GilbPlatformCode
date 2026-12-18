import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { validateStyleSheet, type StyleSheet } from "@kaigilb/gilbplatformcode-style-runtime";
import { StyleStudio, STUDIO_GROUPS, studioSections, useStyleStudio, type StudioController, type UseStyleStudioOptions } from "./index";
import { loadWadaCatalogue, WADA_PALETTE_COUNT } from "./catalogue/index";
import { defaultSheet } from "./studio/model";
import { validSheet } from "./fixtures";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

let ctl: StudioController;
function Host(props: UseStyleStudioOptions) {
  const c = useStyleStudio(props);
  ctl = c;
  return (
    <div>
      <nav>{c.sections.map((s) => <button key={s.id} type="button" data-testid={`sec-${s.id}`} aria-current={c.section === s.id} onClick={() => c.select(s.id)}>{s.label}</button>)}</nav>
      <section data-testid="panel">{c.panel}</section>
      <section data-testid="preview">{c.preview}</section>
      <button type="button" data-testid="host-save" disabled={!c.canSave} onClick={() => void c.save()}>Save</button>
    </div>
  );
}
const accent = () => (document.querySelector(".gs-preview") as HTMLElement).style.getPropertyValue("--accent");
const noWebsite = async () => ({ colors: [], fonts: [] });

describe("studioSections", () => {
  const ids = (w: boolean) => studioSections({ includeWada: true, website: w }).map((s) => s.id);
  it("lists the ids in order, the website one only when asked", () => {
    expect(ids(true)).toEqual(["palettes", "seed", "many", "website", "fonts", "buttons", "windows", "logo", "save"]);
    expect(ids(false)).toEqual(["palettes", "seed", "many", "fonts", "buttons", "windows", "logo", "save"]);
  });
  it("puts each section in its group, with the embedded labels", () => {
    const by = Object.fromEntries(studioSections({ includeWada: true, website: true }).map((s) => [s.id, s]));
    expect(STUDIO_GROUPS.map((g) => g.id)).toEqual(["colours", "parts", "finish"]);
    for (const id of ["palettes", "seed", "many", "website"]) expect(by[id]!.group).toBe("colours");
    for (const id of ["fonts", "buttons", "windows", "logo"]) expect(by[id]!.group).toBe("parts");
    expect(by.save!.group).toBe("finish");
    expect(by.save!.label).toBe("Check & export");
  });
  it("counts the lists, and the palette count follows includeWada", () => {
    const off = studioSections({ includeWada: false, website: false }).find((s) => s.id === "palettes")!.count!;
    const on = studioSections({ includeWada: true, website: false }).find((s) => s.id === "palettes")!.count!;
    expect(off).toBeGreaterThan(0);
    expect(on).toBeGreaterThan(off);
    const s = studioSections({ includeWada: true, website: false });
    for (const id of ["fonts", "buttons", "windows"]) expect(s.find((x) => x.id === id)!.count).toBeGreaterThan(0);
    for (const id of ["seed", "many", "logo", "save"]) expect(s.find((x) => x.id === id)!.count).toBeUndefined();
  });
  it("the Wada count matches the Wada data", async () => {
    expect((await loadWadaCatalogue()).palettes.length).toBe(WADA_PALETTE_COUNT);
  });
  it("every help line is under 60 characters", () => {
    for (const s of studioSections({ includeWada: true, website: true })) expect(s.help.length).toBeLessThan(60);
  });
});

describe("useStyleStudio in a host", () => {
  it("starts on palettes with the listbox, a click changes the preview accent, onChange fires once with a valid sheet", () => {
    const onChange = vi.fn();
    render(<Host onChange={onChange} includeWada={false} />);
    expect(ctl.section).toBe("palettes");
    expect(screen.getByRole("listbox", { name: "Palettes" })).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    const before = accent();
    fireEvent.click(screen.getAllByRole("option")[1]!);
    expect(accent()).not.toBe(before);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(validateStyleSheet(onChange.mock.calls[0]![0]).ok).toBe(true);
  });
  it("select shows another section's panel", () => {
    render(<Host />);
    fireEvent.click(screen.getByTestId("sec-fonts"));
    expect(ctl.section).toBe("fonts");
    expect(screen.getByText("Font pairings")).toBeTruthy();
    act(() => ctl.select("buttons"));
    expect(screen.getByRole("button", { name: "Button style pill" })).toBeTruthy();
  });
  it("startSection chooses the first section", () => {
    render(<Host startSection="windows" />);
    expect(screen.getByRole("button", { name: "Window style glass" })).toBeTruthy();
  });
  it("Save in the host calls onSave once with the validated sheet and ends saved", async () => {
    const onSave = vi.fn();
    render(<Host onSave={onSave} />);
    expect(ctl.whyNoSave).toBeNull();
    fireEvent.click(screen.getByTestId("host-save"));
    await waitFor(() => expect(ctl.saveStatus).toBe("saved"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(validateStyleSheet(onSave.mock.calls[0]![0]).ok).toBe(true);
    expect(ctl.saving).toBe(false);
  });
  it("a sheet whose contrast fails cannot be saved and says why", () => {
    const bad: StyleSheet = validSheet();
    bad.palette = { ...bad.palette, ink: bad.palette.paper };
    const onSave = vi.fn();
    render(<Host initial={bad} onSave={onSave} />);
    expect(ctl.canSave).toBe(false);
    expect(ctl.whyNoSave).toBe("Every contrast check must pass first (see Check & export).");
    expect((screen.getByTestId("host-save") as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId("host-save"));
    expect(onSave).not.toHaveBeenCalled();
  });
  it("the embedded save section has the contrast report but no Save button", () => {
    render(<Host startSection="save" />);
    expect(screen.getByText("Contrast report")).toBeTruthy();
    expect(screen.queryByTestId("gs-save")).toBeNull();
    expect(screen.queryByText("Save is off until every contrast check passes.")).toBeNull();
    expect(screen.getByRole("button", { name: "Download style.tokens.json" })).toBeTruthy();
  });
  it("without extractFromUrl there is no website section and select is a no-op; with one it is there", () => {
    const { unmount } = render(<Host />);
    expect(ctl.sections.some((s) => s.id === "website")).toBe(false);
    act(() => ctl.select("website"));
    expect(ctl.section).toBe("palettes");
    unmount();
    render(<Host extractFromUrl={noWebsite} />);
    expect(ctl.sections.some((s) => s.id === "website")).toBe(true);
    act(() => ctl.select("website"));
    expect(ctl.section).toBe("website");
  });
  it("a rejected value shows its error inside the embedded panel", async () => {
    render(<Host startSection="save" />);
    const input = document.querySelector('input[type="file"][accept*="json"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File([JSON.stringify({ version: 1 })], "style.tokens.json", { type: "application/json" })] } });
    const box = await screen.findByTestId("gs-errors");
    await waitFor(() => expect(box.querySelectorAll("li").length).toBeGreaterThan(0));
    expect(screen.getByTestId("panel").contains(box)).toBe(true);
    expect(ctl.errors.length).toBeGreaterThan(0);
  });
  it("startSection website without extractFromUrl starts on palettes", () => {
    render(<Host startSection="website" />);
    expect(ctl.section).toBe("palettes");
    expect(ctl.sections.some((s) => s.id === ctl.section)).toBe(true);
  });
  it("select clears a palette peek", () => {
    render(<Host includeWada={false} />);
    const before = accent();
    const list = screen.getByRole("listbox", { name: "Palettes" });
    fireEvent.keyDown(list, { key: "ArrowDown" });
    expect(accent()).not.toBe(before);
    act(() => ctl.select("seed"));
    expect(accent()).toBe(before);
  });
  it("with a vault, save() writes through the store and reports ids and failure text", async () => {
    const calls: string[] = [];
    const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/c")) return new Response(null, { status: 201, headers: { location: `https://vault.test/lws/vault/v/e/${calls.length}`, etag: '"1"' } });
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;
    const onSave = vi.fn();
    const onSaved = vi.fn();
    render(<Host onSave={onSave} onSaved={onSaved} vault={{ vaultBase: "https://vault.test", vaultId: "v", publicGrantee: "https://example.test/base/t/PublicGrantee", fetch: f, auth: async () => ({}) }} />);
    fireEvent.click(screen.getByTestId("host-save"));
    await waitFor(() => expect(ctl.saveStatus).toBe("saved"));
    expect(onSave).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.endsWith("/c")).length).toBe(3);
  });
  it("a vault failure gives failed and the server text", async () => {
    const f = (async () => new Response("no", { status: 403 })) as unknown as typeof fetch;
    render(<Host vault={{ vaultBase: "https://vault.test", vaultId: "v", publicGrantee: "https://example.test/base/t/PublicGrantee", fetch: f, auth: async () => ({}) }} />);
    fireEvent.click(screen.getByTestId("host-save"));
    await waitFor(() => expect(ctl.saveStatus).toBe("failed"));
    expect(ctl.saveMessage).toMatch(/HTTP 403/);
  });
});

describe("<StyleStudio> is unchanged on top of the hook", () => {
  it("shows all 9 tabs with today's labels", () => {
    render(<StyleStudio initial={defaultSheet()} />);
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Palettes", "One colour", "Many colours", "From website", "Fonts", "Buttons", "Windows", "Logo", "Check & export"]);
    fireEvent.click(screen.getByRole("tab", { name: "From website" }));
    expect(screen.getByText(/Not connected/)).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Check & export" }));
    expect(screen.getByTestId("gs-save")).toBeTruthy();
  });
});
