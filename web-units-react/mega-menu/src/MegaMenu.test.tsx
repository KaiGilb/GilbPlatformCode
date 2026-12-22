// The Vue unit's MegaMenu tests, for the React part: the menu is always in the page and a popover holds "open".
import "../test/popover";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { hydrateRoot } from "react-dom/client";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { StrictMode, type ReactNode } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import axe from "axe-core";
import { FOCUSABLE_SELECTOR, MegaMenu, type MegaMenuProps, type MenuGroup, type MenuStack } from "./index";
import { enhanceMegaMenu, enhanceMegaMenus } from "./enhance";

/** jsdom follows a real click on `<a href>`. Stop that without touching the part's own handler. */
const stopAnchorNav = (e: Event) => {
  if ((e.target as Element).closest?.("a")) e.preventDefault();
};
beforeEach(() => document.addEventListener("click", stopAnchorNav));
afterEach(() => {
  cleanup();
  document.removeEventListener("click", stopAnchorNav);
  document.body.innerHTML = "";
  document.body.style.overflow = "";
  vi.restoreAllMocks();
});

const GROUPS: MenuGroup[] = [
  {
    heading: "Product",
    span: 6,
    items: [{ label: "Pricing", sub: "Pay for what you keep.", href: "/pricing/" }, { label: "News", href: "/news/" }],
    cta: { label: "Join", href: "/waitlist/" },
  },
  { heading: "Who it is for", columns: 2, span: 6, items: [{ label: "Founders", sub: "Ship something." }, { label: "Families", sub: "Share it." }] },
  { heading: "Apps", items: [{ label: "External app", href: "https://example.test/app", external: true }, { label: "Library", href: "/apps/" }] },
];

const draw = (props: Partial<MegaMenuProps> = {}) => render(<MegaMenu groups={GROUPS} panelId="menu" {...props} />);
const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const all = (s: string) => [...document.querySelectorAll<HTMLElement>(s)];
const menu = () => q(".gw-mega");
const isOpen = () => menu().matches(":popover-open");
const show = () => menu().showPopover();
const link = (text: string) => all(".gw-mega-link").find((a) => a.textContent!.includes(text))!;
const key = (k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  (document.activeElement ?? document.body).dispatchEvent(e);
  return e;
};

describe("closed", () => {
  test("every link is in the built HTML, inside a popover the host's button can open; no script needed", () => {
    const html = renderToStaticMarkup(<MegaMenu groups={GROUPS} panelId="menu" />);
    expect(html).toContain('id="menu" popover="auto"');
    expect(html).toContain('data-enhance="mega-menu"');
    for (const h of ["/pricing/", "/news/", "/waitlist/", "/apps/", "https://example.test/app"]) expect(html).toContain(`href="${h}"`);
    expect(html.match(/popoverTarget="menu" popoverTargetAction="hide"/g)).toHaveLength(2);
    expect(html).not.toMatch(/\son[a-z]+=|autofocus/i);
  });
  test("closed, it leaves body overflow and the keyboard alone", () => {
    draw();
    expect(isOpen()).toBe(false);
    expect(document.body.style.overflow).toBe("");
    expect(key("Tab").defaultPrevented).toBe(false);
    expect(key("Escape").defaultPrevented).toBe(false);
  });
});

describe("open sheet", () => {
  test("a dialog and a nav have their own names, with one heading and list per group", () => {
    draw();
    show();
    expect(q("[role=dialog]").getAttribute("aria-label")).toBe("Site menu");
    expect(q("[role=dialog]").getAttribute("aria-modal")).toBe("true");
    expect(q("nav").getAttribute("aria-label")).toBe("Main");
    expect(all(".gw-mega-label").map((e) => e.textContent)).toEqual(["Product", "Who it is for", "Apps"]);
    for (const list of all("ul")) expect(document.getElementById(list.getAttribute("aria-labelledby")!)).not.toBeNull();
  });
  test("the words, sizes and id are the host's; two menus get different ids", () => {
    draw({ label: "Menu", navLabel: "Pages", closeLabel: "Shut", sheetHeight: "60dvh", maxWidth: "50rem" });
    expect(q("[role=dialog]").getAttribute("aria-label")).toBe("Menu");
    expect(q("nav").getAttribute("aria-label")).toBe("Pages");
    expect(q(".gw-mega-close").textContent).toBe("Shut");
    expect(menu().style.getPropertyValue("--gw-mega-sheet")).toBe("60dvh");
    expect(menu().style.getPropertyValue("--gw-mega-max")).toBe("50rem");
    cleanup();
    render(<><MegaMenu groups={GROUPS} /><MegaMenu groups={GROUPS} /></>);
    const [a, b] = all(".gw-mega");
    expect(a!.id).toBeTruthy();
    expect(a!.id).not.toBe(b!.id);
  });
  test("an item with href is a link; an item without is plain text with no tab stop", () => {
    draw();
    expect(all(".gw-mega-static").map((e) => e.textContent)).toEqual(["FoundersShip something.", "FamiliesShare it."]);
    expect(all(".gw-mega-static a, .gw-mega-static button, .gw-mega-static [tabindex]")).toEqual([]);
  });
  test("the footer sits above Close, and is absent when there is none", () => {
    draw();
    expect(document.querySelector(".gw-mega-footer")).toBeNull();
    cleanup();
    draw({ footer: <a href="/legal/">Legal</a> });
    expect(q(".gw-mega-footer").nextElementSibling).toBe(q(".gw-mega-close"));
  });
});

describe("scroll lock and focus", () => {
  test("opening hides overflow and focuses the first destination; closing puts the host's value back, each time", () => {
    document.body.style.overflow = "scroll";
    draw();
    for (let i = 0; i < 2; i++) {
      show();
      expect(document.body.style.overflow).toBe("hidden");
      expect(document.activeElement).toBe(link("Pricing"));
      menu().hidePopover();
      expect(document.body.style.overflow).toBe("scroll");
    }
  });
  test("unmounting while open restores the overflow and removes the key listener", () => {
    const view = draw();
    show();
    view.unmount();
    expect(document.body.style.overflow).toBe("");
    expect(key("Escape").defaultPrevented).toBe(false);
  });
});

describe("keyboard", () => {
  test("Escape closes, is default-prevented and says 'esc'; a later Escape says nothing", () => {
    const onClose = vi.fn();
    draw({ onClose });
    show();
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(isOpen()).toBe(false);
    key("Escape");
    expect(onClose.mock.calls).toEqual([["esc"]]);
  });
  test("Tab wraps at the last destination and Shift+Tab at the first", () => {
    draw();
    show();
    const items = all(".gw-mega-sheet").flatMap((s) => [...s.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)]);
    items[items.length - 1]!.focus();
    expect(key("Tab").defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(items[0]);
    expect(key("Tab", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(items[items.length - 1]);
    items[1]!.focus();
    expect(key("Tab").defaultPrevented).toBe(false);
  });
  test("Tab and Shift+Tab from outside the sheet both go to the first destination", () => {
    draw();
    const outside = document.body.appendChild(document.createElement("button"));
    show();
    for (const shiftKey of [false, true]) {
      outside.focus();
      key("Tab", { shiftKey });
      expect(document.activeElement).toBe(link("Pricing"));
    }
  });
  test("a focusable footer control that is not a destination keeps the browser's Tab", () => {
    draw({ footer: <input aria-label="Find" /> });
    show();
    q("input").focus();
    expect(key("Tab").defaultPrevented).toBe(false);
  });
});

describe("close reasons", () => {
  test("a link (also the call to action), the band below and Close each say their own; the empty sheet is 'outside'", () => {
    const onClose = vi.fn();
    draw({ onClose });
    for (const el of [link("Pricing"), link("Join"), q(".gw-mega-catcher"), q(".gw-mega-close"), q(".gw-mega-sheet"), q(".gw-mega-nav"), q(".gw-mega-body")]) {
      show();
      fireEvent.click(el);
      expect(isOpen()).toBe(false);
    }
    expect(onClose.mock.calls.map((c) => c[0])).toEqual(["link", "link", "outside", "button", "outside", "outside", "outside"]);
  });
  test("a click on static text or a list leaves it open; a click on a link's words closes it", () => {
    draw();
    show();
    fireEvent.click(q(".gw-mega-static"));
    fireEvent.click(q("ul"));
    expect(isOpen()).toBe(true);
    fireEvent.click(link("Pricing").querySelector("span")!);
    expect(isOpen()).toBe(false);
  });
  test("pointer enter and leave are reported from the sheet", () => {
    const onPointerEnter = vi.fn();
    const onPointerLeave = vi.fn();
    draw({ onPointerEnter, onPointerLeave });
    fireEvent.mouseOver(q(".gw-mega-sheet"), { relatedTarget: document.body });
    fireEvent.mouseOut(q(".gw-mega-sheet"), { relatedTarget: document.body });
    expect(onPointerEnter).toHaveBeenCalled();
    expect(onPointerLeave).toHaveBeenCalled();
  });
  test("Close and the band are type=button, and the Close svg and the band are hidden from screen readers", () => {
    draw();
    expect(q<HTMLButtonElement>(".gw-mega-close").type).toBe("button");
    expect(q(".gw-mega-close svg").getAttribute("aria-hidden")).toBe("true");
    expect(q(".gw-mega-catcher").getAttribute("aria-hidden")).toBe("true");
    expect(q(".gw-mega-catcher").tabIndex).toBe(-1);
  });
});

describe("the open prop, for a web app that holds the state", () => {
  test("opens and closes the menu; its own closing is not reported back; StrictMode takes it on once", () => {
    const onClose = vi.fn();
    const el = (open: boolean) => <StrictMode><MegaMenu groups={GROUPS} open={open} onClose={onClose} /></StrictMode>;
    const view = render(el(true));
    expect(isOpen()).toBe(true);
    view.rerender(el(false));
    expect(isOpen()).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
    view.rerender(el(true));
    key("Escape");
    expect(onClose.mock.calls).toEqual([["esc"]]);
  });
});

describe("the script on a built page", () => {
  test("found by data-enhance; a second call adds nothing; off takes it away", () => {
    document.body.innerHTML = renderToStaticMarkup(<MegaMenu groups={GROUPS} panelId="menu" />);
    enhanceMegaMenus();
    const off = enhanceMegaMenu(menu());
    enhanceMegaMenus();
    const seen = vi.fn();
    menu().addEventListener("gw-mega-close", seen);
    show();
    fireEvent.click(link("Pricing"));
    expect(seen).toHaveBeenCalledTimes(1);
    off();
    expect(q("[role=dialog]").hasAttribute("aria-modal")).toBe(false);
    show();
    fireEvent.click(link("Pricing"));
    expect(isOpen()).toBe(true);
  });
});

describe("link component", () => {
  test("an internal link and call to action get `to`; an external one stays an anchor", () => {
    const Link = ({ to, children, ...rest }: { to?: string; children?: ReactNode }) => <a {...rest} href={`#route:${to}`}>{children}</a>;
    draw({ linkComponent: Link });
    expect(link("Pricing").getAttribute("href")).toBe("#route:/pricing/");
    expect(link("Join").getAttribute("href")).toBe("#route:/waitlist/");
    expect(link("External").getAttribute("href")).toBe("https://example.test/app");
  });
});

const STACK: (MenuGroup | MenuStack)[] = [
  { heading: "Main", items: [{ label: "One", href: "/1/" }], cta: { label: "Go", href: "/go/" } },
  { stack: [{ heading: "Side", tone: "quiet", items: [{ label: "Two", href: "/2/" }] }, { heading: "Also", tone: "quiet", items: [{ label: "Three", sub: "s", href: "/3/" }] }], span: 4 },
];

describe("rows, spans, tones and stacks", () => {
  test("the call to action is its group's last row and one stagger index runs through every row", () => {
    draw({ groups: STACK });
    expect(all(".gw-mega-item").map((e) => e.style.getPropertyValue("--i"))).toEqual(["0", "1", "2", "3"]);
    expect(all(".gw-mega-item")[1]!.textContent).toBe("Go");
  });
  test.each([[1, 12], [2, 6], [3, 4], [5, 2]])("%i groups span %i of 12 each", (count, want) => {
    draw({ groups: Array.from({ length: count }, (_, i) => ({ heading: `H${i}`, items: [] })) });
    expect(all(".gw-mega-group").map((e) => e.style.getPropertyValue("--gw-mega-span"))).toEqual(Array(count).fill(String(want)));
  });
  test("a stack is one cell with each group under its own heading; its span is its own", () => {
    draw({ groups: STACK });
    const cells = all(".gw-mega-group");
    expect(cells).toHaveLength(2);
    expect(cells[1]!.classList.contains("gw-mega-stack")).toBe(true);
    expect(cells[1]!.style.getPropertyValue("--gw-mega-span")).toBe("4");
    expect(cells[1]!.querySelectorAll("ul")).toHaveLength(2);
    const ids = all(".gw-mega-label").map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
  test("quiet, card and link tones, as in the Vue part", () => {
    draw({ groups: STACK });
    expect(all(".gw-mega-quiet").map((e) => e.textContent)).toEqual(["Two", "Three"]);
    expect(all("ul").map((u) => u.classList.contains("gw-mega-list-plain"))).toEqual([false, true, false]);
    expect(link("One").querySelector("span")!.className).toBe("gw-mega-item-label gw-mega-display");
    cleanup();
    draw({ groups: [{ heading: "C", tone: "card", items: [{ label: "a", href: "/a/" }] }, { heading: "S", items: [{ label: "b" }] }, { heading: "M", items: [{ label: "c" }, { label: "d", href: "/d/" }] }] });
    expect(all("ul").map((u) => u.classList.contains("gw-mega-list-card"))).toEqual([true, true, false]);
  });
});

test("the server's HTML hydrates with no mismatch", () => {
  const el = document.body.appendChild(document.createElement("div"));
  el.innerHTML = renderToString(<MegaMenu groups={GROUPS} />);
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  let root!: ReturnType<typeof hydrateRoot>;
  act(() => void (root = hydrateRoot(el, <MegaMenu groups={GROUPS} />, { onRecoverableError: (e) => console.error(e) })));
  expect(errors.mock.calls).toEqual([]);
  act(() => root.unmount());
});

test("axe: no violations when open (jsdom; contrast is measured in the browser)", async () => {
  draw();
  show();
  const r = await axe.run(document.body, { rules: { "color-contrast": { enabled: false }, region: { enabled: false } } });
  expect(r.violations.map((v) => v.id)).toEqual([]);
});

describe("the style", () => {
  const css = readFileSync(join(process.cwd(), "src", "mega-menu.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  test("links, the call to action and Close are at least 44px tall", () => {
    expect(css).toContain(".gw-mega-link, .gw-mega-cta, .gw-mega-close { min-height: 44px; }");
  });
  test("the closed popover is never given a display of its own", () => {
    expect(css).not.toMatch(/^\.gw-mega \{[^}]*display:/m);
  });
  test("motion only without reduced motion", () => {
    expect(css).toMatch(/prefers-reduced-motion: no-preference\)[\s\S]*gw-mega-in/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{ \.gw-mega-link/);
  });
});
