// Ported from web-units/app-store-button's tests.
import { cleanup, fireEvent, render } from "@testing-library/react";
import axe from "axe-core";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { $, axeOptions } from "../test/helpers";
import { AppStoreButton } from "./AppStoreButton";

afterEach(() => { cleanup(); document.body.innerHTML = ""; vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const HREF = "https://apps.example.test/app/id1";
const a = () => $<HTMLAnchorElement>("a")!;

describe("AppStoreButton", () => {
  test("a link to the store that opens a new tab with noopener, with the default words", () => {
    render(<AppStoreButton href={HREF} />);
    expect([a().getAttribute("href"), a().getAttribute("target"), a().getAttribute("rel"), a().textContent]).toEqual([HREF, "_blank", "noopener", "Get the app"]);
    expect(a().className).toBe("gw-app gw-app-header");
  });
  test.each([[""], [undefined]])("with no address (%s) nothing is drawn", (href) => {
    expect(renderToString(<AppStoreButton href={href} />)).toBe("");
  });
  test("the visible words are the name unless a longer one is given", () => {
    render(<AppStoreButton href={HREF} label="Last ned appen" />);
    expect(a().hasAttribute("aria-label")).toBe(false);
    cleanup();
    render(<AppStoreButton href={HREF} ariaLabel="Get the app: Example" variant="inline" />);
    expect(a().getAttribute("aria-label")).toBe("Get the app: Example");
    expect(a().classList.contains("gw-app-inline")).toBe(true);
  });
  test("a click tells the address, the words and the place, and does not stop the link", () => {
    const onClick = vi.fn();
    render(<AppStoreButton href={HREF} location="footer" onClick={onClick} />);
    let stopped = true;
    document.body.addEventListener("click", (e) => { stopped = e.defaultPrevented; e.preventDefault(); }, { once: true });
    fireEvent.click(a());
    expect(onClick.mock.calls).toEqual([[{ href: HREF, label: "Get the app", location: "footer" }]]);
    expect(stopped).toBe(false);
  });
  test("the glyph is hidden from screen readers; it can be replaced or left out", () => {
    render(<AppStoreButton href={HREF} />);
    expect([$("svg")!.getAttribute("aria-hidden"), $("svg")!.getAttribute("focusable")]).toEqual(["true", "false"]);
    cleanup();
    render(<AppStoreButton href={HREF} icon={<i>own</i>} />);
    expect($("svg")).toBeNull();
    expect($("a i")!.textContent).toBe("own");
    cleanup();
    render(<AppStoreButton href={HREF} icon={null} />);
    expect(a().children).toHaveLength(1);
  });
  test("the server's HTML holds no handler and hydrates with no mismatch", async () => {
    const el = <AppStoreButton href={HREF} onClick={() => {}} />;
    const host = document.createElement("div");
    host.innerHTML = renderToString(el);
    expect(host.innerHTML).not.toMatch(/\son[a-z]+=/);
    document.body.appendChild(host);
    const errors: unknown[] = [];
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.spyOn(console, "error").mockImplementation((...args) => { errors.push(args); });
    const root = await act(async () => hydrateRoot(host, el, { onRecoverableError: (e) => errors.push(e) }));
    expect(errors).toEqual([]);
    await act(async () => root.unmount());
  });
  test("axe: none, for each variant and with a longer name", async () => {
    render(<main><AppStoreButton href={HREF} /><AppStoreButton href={HREF} variant="inline" ariaLabel="Get the app on the store" /></main>);
    expect((await axe.run(document.body, axeOptions)).violations).toEqual([]);
  });
});

test("style: colours in variables, border-box, 44 px high, no fade under reduced motion", () => {
  const style = readFileSync(join(process.cwd(), "src", "app-store-button.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const bad = [...style.matchAll(/#[0-9a-fA-F]{3,8}\b|\brgba?\(/g)].filter((m) => !/var\(--site-block-[a-z-]+,\s*$/.test(style.slice(Math.max(0, m.index - 80), m.index)));
  expect(bad).toEqual([]);
  expect(style).toContain(".gw-app, .gw-app * { box-sizing: border-box; }");
  expect(style).toContain("min-height: 44px");
  expect(style).toMatch(/prefers-reduced-motion: reduce\) \{ \.gw-app \{ transition: none; \} \}/);
});
