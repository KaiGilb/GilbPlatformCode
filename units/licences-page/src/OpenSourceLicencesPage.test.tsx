// Ported from the source app; changes are named in the README (test changes), each marked "unit:" here.
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenSourceLicencesPage, LICENCES_HEADING, LICENCES_LINE, LICENCES_LOAD_FAILED } from "./OpenSourceLicencesPage";

const FILE = {
  packages: [
    { name: "alpha", version: "1.2.3", license: "MIT", source: "https://github.com/me/alpha", text: "k1" },
    { name: "beta", version: "2.0.0", license: "Apache-2.0", source: "git@example.test:beta", text: null },
    { name: "gamma", version: "3.0.0", license: "ISC", source: "https://github.com/me/gamma", text: "k1" },
  ],
  texts: { k1: "Permission is hereby granted, free of charge" },
};
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as unknown as Response;

afterEach(() => vi.restoreAllMocks());

// unit: no router around the page: it needs none now.
const show = () => render(<OpenSourceLicencesPage />);

describe("OpenSourceLicencesPage", () => {
  it("shows the heading and its line, then one row per package with name, version, licence and a source link", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(FILE)));
    show();
    expect(screen.getByRole("heading", { name: LICENCES_HEADING })).toBeInTheDocument();
    expect(screen.getByText(LICENCES_LINE)).toBeInTheDocument();
    expect(LICENCES_LINE).toBe("This app uses these open-source parts. Each is used as its makers publish it.");
    expect(await screen.findByRole("button", { name: "alpha 1.2.3" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "beta 2.0.0" })).toBeInTheDocument();
    expect(screen.getByText("Apache-2.0")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: "Source" });
    // A source that is not a web address is not made a link.
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["https://github.com/me/alpha", "https://github.com/me/gamma"]);
    expect(links[0]).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByTestId("licence-text")).toBeNull();
  });

  it("a part inside a package says so in its hover title only (no extra text on screen)", async () => {
    const file = { ...FILE, packages: [...FILE.packages, { name: "JBIG2 decoder (wasm)", version: "6.5.438", license: "BSD-3-Clause AND Apache-2.0", source: "https://github.com/mozilla/pdf.js", text: "k1", inside: "pdfjs-dist" }] };
    vi.stubGlobal("fetch", vi.fn(async () => ok(file)));
    show();
    const inside = await screen.findByRole("button", { name: "JBIG2 decoder (wasm) 6.5.438" });
    expect(inside).toHaveAttribute("title", "inside pdfjs-dist");
    expect(screen.queryByText(/inside pdfjs-dist/)).toBeNull();
    expect(screen.getByRole("button", { name: "alpha 1.2.3" })).not.toHaveAttribute("title");
  });

  it("a row opens its full licence text, and a second press closes it", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(FILE)));
    const user = userEvent.setup();
    show();
    const row = await screen.findByRole("button", { name: "alpha 1.2.3" });
    await user.click(row);
    expect(screen.getByTestId("licence-text")).toHaveTextContent("Permission is hereby granted, free of charge");
    expect(row).toHaveAttribute("aria-expanded", "true");
    await user.click(row);
    expect(screen.queryByTestId("licence-text")).toBeNull();
    await user.click(screen.getByRole("button", { name: "beta 2.0.0" }));
    expect(screen.getByTestId("licence-text")).toHaveTextContent("No licence text came with this part.");
  });

  it("loads the list when the page opens (once), and not before", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ok(FILE));
    vi.stubGlobal("fetch", fetchMock);
    expect(fetchMock).not.toHaveBeenCalled();
    show();
    await screen.findByRole("button", { name: "alpha 1.2.3" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // The address is the base plus the fixed name, and the browser must ask the server (the list can change with a release).
    // unit: `?.` on the first call, for this unit's stricter tsconfig (noUncheckedIndexedAccess).
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`${import.meta.env.BASE_URL}licences.json`);
    expect((fetchMock.mock.calls[0] as unknown[])[1]).toMatchObject({ cache: "no-cache" });
  });

  it("says so when the list cannot be loaded", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 404 }) as unknown as Response));
    show();
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(LICENCES_LOAD_FAILED));
    expect(screen.queryByRole("list")).toBeNull();
  });
});
