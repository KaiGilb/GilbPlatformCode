// The Vue unit's LanguageSwitcher tests, for the React part.
import { afterEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { StrictMode, type ReactNode } from "react";
import axe from "axe-core";
import { LanguageSwitcher, type LanguageSwitcherProps } from "./index";
import { enhanceLanguageSwitcher, enhanceLanguageSwitchers } from "./enhance";

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});
const axeIds = async () => (await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } })).violations.map((v) => v.id);
const LANGS = [
  { code: "en", name: "English", flag: "us" },
  { code: "nb", name: "Norsk", flag: "no" },
  { code: "de", name: "Deutsch", flag: "de" },
];
const draw = (props: Partial<LanguageSwitcherProps> = {}) => render(<LanguageSwitcher languages={LANGS} current="en" {...props} />);
const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const button = () => q("summary");
const details = () => q<HTMLDetailsElement>("details");
const items = () => [...document.querySelectorAll<HTMLElement>(".gw-lang-item")];
const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
const open = () => button().click();

describe("closed", () => {
  test("a button named for the current language, which is written on it; closed", () => {
    draw();
    expect(button().getAttribute("aria-label")).toBe("Language: English. Change language");
    expect(button().textContent).toBe("English");
    expect(details().open).toBe(false);
  });
  test("it is a disclosure, not a listbox or a menu", () => {
    draw();
    open();
    expect(document.querySelector("[role=listbox],[role=option],[role=menu],[role=menuitem],[aria-haspopup]")).toBeNull();
  });
  test("flags are data and optional: a key, other text as a badge, or none", () => {
    draw({ languages: [{ code: "en", name: "English", flag: "gb" }, { code: "pt", name: "Português", flag: "br" }, { code: "sv", name: "Svenska" }] });
    expect(button().querySelector("svg.gw-lang-flag")!.getAttribute("viewBox")).toBe("0 0 60 30");
    expect([...document.querySelectorAll(".gw-lang-badge")].map((e) => e.getAttribute("data-badge"))).toEqual(["BR"]);
    expect(items()[1]!.querySelector(".gw-lang-flag")).toBeNull();
    expect(items().map((i) => i.textContent)).toEqual(["Português", "Svenska"]);
  });
  test("a code the list does not hold falls back to the first language; no languages draws nothing", () => {
    draw({ current: "xx" });
    expect(button().textContent).toBe("English");
    cleanup();
    draw({ languages: [] });
    expect(document.querySelector(".gw-lang")).toBeNull();
  });
  test("the words are the host's, and a name holding $& is kept as typed", () => {
    draw({ buttonLabel: "Språk: {name}. Bytt språk", listLabel: "Språk", languages: [{ code: "x", name: "a$&b" }] });
    expect(button().getAttribute("aria-label")).toBe("Språk: a$&b. Bytt språk");
    expect(q("ul").getAttribute("aria-label")).toBe("Språk");
  });
});

describe("the links", () => {
  test("plain links to the other languages, with hreflang and lang, in the built HTML", () => {
    const html = renderToStaticMarkup(<LanguageSwitcher languages={LANGS} current="en" hrefFor={(c) => `/${c}/about/`} />);
    expect(html).toContain("<details");
    for (const c of ["nb", "de"]) expect(html).toContain(`href="/${c}/about/" lang="${c}" hrefLang="${c}"`);
    expect(html).not.toContain('href="/en/about/"');
    expect(html).not.toMatch(/\son[a-z]+=/);
  });
  test("with no hrefFor they go to each language's front page", () => {
    draw();
    expect(items().map((i) => i.getAttribute("href"))).toEqual(["/nb/", "/de/"]);
  });
  test("a host link component gets the address as `to`", () => {
    const Link = ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => <a {...rest} href={`#route:${to}`}>{children}</a>;
    draw({ linkComponent: Link });
    expect(items()[0]!.getAttribute("href")).toBe("#route:/nb/");
  });
  test("onSelect without hrefFor: buttons; choosing says the code, closes and returns focus", () => {
    const onSelect = vi.fn();
    draw({ onSelect });
    expect(items().every((i) => i.tagName === "BUTTON")).toBe(true);
    expect(items().map((i) => i.getAttribute("lang"))).toEqual(["nb", "de"]);
    open();
    items()[0]!.click();
    expect(onSelect.mock.calls).toEqual([["nb"]]);
    expect(details().open).toBe(false);
    expect(document.activeElement).toBe(button());
  });
  test("with both, a link that also says the code", () => {
    const onSelect = vi.fn();
    draw({ onSelect, hrefFor: (c) => `#${c}` });
    open();
    items()[1]!.click();
    expect(onSelect.mock.calls).toEqual([["de"]]);
    expect(details().open).toBe(false);
  });
  test("renderFlag replaces the drawn flag on the button and the items", () => {
    draw({ renderFlag: (l) => <i className="custom">{l.code}</i> });
    expect([...document.querySelectorAll(".custom")].map((e) => e.textContent)).toEqual(["en", "nb", "de"]);
    expect(document.querySelector("svg.gw-lang-flag")).toBeNull();
  });
  test("placement start lines the list up with the button's left edge", () => {
    draw({ placement: "start" });
    expect(q("ul").classList.contains("gw-lang-start")).toBe(true);
  });
});

describe("the script", () => {
  test("Escape closes it and returns focus, also when focus was still on the page", () => {
    draw();
    open();
    expect(details().open).toBe(true);
    key(document.body, "Escape");
    expect(details().open).toBe(false);
    expect(document.activeElement).toBe(button());
  });
  test("Escape with focus in the list closes it and returns focus", () => {
    draw();
    open();
    items()[1]!.focus();
    key(items()[1]!, "Escape");
    expect(details().open).toBe(false);
    expect(document.activeElement).toBe(button());
  });
  test("a press outside closes it without moving focus; a press inside does not", () => {
    draw();
    open();
    items()[0]!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(details().open).toBe(true);
    document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
    expect(details().open).toBe(false);
    expect(document.activeElement).not.toBe(button());
  });
  test("focus moving outside (Tab out) closes it", () => {
    draw();
    const other = document.body.appendChild(document.createElement("button"));
    open();
    other.focus();
    expect(details().open).toBe(false);
    expect(document.activeElement).toBe(other);
  });
  test("ArrowDown on the button opens it on the first; arrows, Home and End move and wrap; ArrowUp on the last", () => {
    draw();
    button().focus();
    key(button(), "ArrowDown");
    expect(details().open).toBe(true);
    const [a, b] = items();
    expect(document.activeElement).toBe(a);
    for (const [from, k, to] of [[a, "ArrowDown", b], [b, "ArrowDown", a], [a, "ArrowUp", b], [b, "Home", a], [a, "End", b]] as const) {
      key(from!, k);
      expect(document.activeElement).toBe(to);
    }
    key(b!, "Escape");
    key(button(), "ArrowUp");
    expect(document.activeElement).toBe(b);
  });
  test("on a built page it is found by data-enhance, a second call adds nothing, and off removes every listener", () => {
    document.body.innerHTML = renderToStaticMarkup(<LanguageSwitcher languages={LANGS} current="en" />);
    const add = vi.spyOn(document, "addEventListener");
    const remove = vi.spyOn(document, "removeEventListener");
    enhanceLanguageSwitchers();
    const off = enhanceLanguageSwitcher(q("[data-enhance]"));
    enhanceLanguageSwitchers();
    expect(add.mock.calls.map((c) => c[0]).sort()).toEqual(["focusin", "keydown", "pointerdown"]);
    off();
    expect(remove.mock.calls.map((c) => c[0]).sort()).toEqual(["focusin", "keydown", "pointerdown"]);
    details().open = true;
    key(document.body, "Escape");
    expect(details().open).toBe(true);
  });
  test("StrictMode takes it on once; a new current language closes the list", () => {
    const el = (current: string) => <StrictMode><LanguageSwitcher languages={LANGS} current={current} /></StrictMode>;
    const view = render(el("en"));
    open();
    view.rerender(el("nb"));
    expect(details().open).toBe(false);
    open();
    key(document.body, "Escape");
    expect(details().open).toBe(false);
  });
});

test("the server's HTML hydrates with no mismatch", () => {
  const el = document.body.appendChild(document.createElement("div"));
  el.innerHTML = renderToString(<LanguageSwitcher languages={LANGS} current="nb" />);
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  let root!: ReturnType<typeof hydrateRoot>;
  act(() => void (root = hydrateRoot(el, <LanguageSwitcher languages={LANGS} current="nb" />, { onRecoverableError: (e) => console.error(e) })));
  expect(errors.mock.calls).toEqual([]);
  act(() => root.unmount());
});

test("axe: no violations closed, open with links and with buttons, and with badges", async () => {
  for (const props of [{}, { onSelect: () => {} }, { languages: [{ code: "ar", name: "العربية", flag: "ar" }, ...LANGS], current: "ar" }]) {
    draw(props);
    expect(await axeIds()).toEqual([]);
    open();
    expect(await axeIds()).toEqual([]);
    cleanup();
  }
});
