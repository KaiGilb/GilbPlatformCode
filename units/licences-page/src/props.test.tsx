// New in this unit: the `back` prop, the `url` prop, the defaults, and the exports.
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as entry from "./index";
import { LicencesView, OpenSourceLicencesPage, LICENCES_URL } from "./OpenSourceLicencesPage";

const FILE = { packages: [{ name: "alpha", version: "1.2.3", license: "MIT", source: "https://example.test/alpha", text: "k1" }], texts: { k1: "MIT text" } };
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

afterEach(() => vi.restoreAllMocks());

describe("back", () => {
  it("is drawn after the list, in the place the app's link was, when given", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(FILE)));
    render(<OpenSourceLicencesPage back={<a href="/home">Back home</a>} />);
    const back = screen.getByRole("link", { name: "Back home" });
    expect(back).toHaveAttribute("href", "/home");
    await screen.findByRole("button", { name: "alpha 1.2.3" });
    // The last thing in the page, after the list.
    const main = screen.getByRole("main");
    expect(main.lastElementChild).toBe(back);
    expect(screen.getByRole("list").compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it("is drawn by LicencesView in every state", () => {
    for (const load of [{ state: "loading" }, { state: "failed" }, { state: "ready", file: FILE }] as const) {
      const { unmount } = render(<LicencesView load={load} back={<span data-testid="b">B</span>} />);
      expect(screen.getByTestId("b")).toHaveTextContent("B");
      unmount();
    }
  });
  it("is absent by default: no link, no router needed, nothing after the list", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(FILE)));
    render(<OpenSourceLicencesPage />);
    await screen.findByRole("button", { name: "alpha 1.2.3" });
    expect(screen.queryByRole("link", { name: /back/i })).toBeNull();
    expect(screen.getByRole("main").lastElementChild).toBe(screen.getByRole("list"));
    expect(screen.getByRole("main").textContent).not.toMatch(/GilbApp/);
  });
});

describe("url", () => {
  it("is fetched when given, instead of the Vite base + licences.json", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok(FILE));
    vi.stubGlobal("fetch", fetchMock);
    render(<OpenSourceLicencesPage url="/other/place/licences.json" />);
    await screen.findByRole("button", { name: "alpha 1.2.3" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("/other/place/licences.json");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit", cache: "no-cache" });
  });
  it("is the Vite base + licences.json when absent", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok(FILE));
    vi.stubGlobal("fetch", fetchMock);
    render(<OpenSourceLicencesPage />);
    await screen.findByRole("button", { name: "alpha 1.2.3" });
    expect(LICENCES_URL).toBe(`${import.meta.env.BASE_URL}licences.json`);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(LICENCES_URL);
  });
  it("a changed url loads the new list", async () => {
    const fetchMock = vi.fn(async (url: string) => ok(url === "/b.json" ? { packages: [{ name: "beta", version: "2.0.0", license: "ISC", source: "", text: null }], texts: {} } : FILE));
    vi.stubGlobal("fetch", fetchMock);
    const { rerender } = render(<OpenSourceLicencesPage url="/a.json" />);
    await screen.findByRole("button", { name: "alpha 1.2.3" });
    rerender(<OpenSourceLicencesPage url="/b.json" />);
    await waitFor(() => expect(screen.getByRole("button", { name: "beta 2.0.0" })).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("the entry", () => {
  it("exports the page, the view and the words", () => {
    expect(Object.keys(entry).sort()).toEqual(["LICENCES_HEADING", "LICENCES_LINE", "LICENCES_LOAD_FAILED", "LICENCES_URL", "LICENCE_NO_TEXT", "LicencesView", "OpenSourceLicencesPage"]);
  });
  it("says 'This app', never the name of an app", () => {
    expect(entry.LICENCES_LINE).toBe("This app uses these open-source parts. Each is used as its makers publish it.");
  });
});
