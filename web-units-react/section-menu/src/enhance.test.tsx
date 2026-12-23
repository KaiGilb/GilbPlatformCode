// The script on a built page, with no React in the page: what the README promises and the Vue tests cannot say.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { StrictMode, createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SectionMenu, type SectionMenuHandle, type WebMenu } from "./index";
import { enhanceSectionMenu, enhanceSectionMenus } from "./enhance";

const MENU: WebMenu = {
  sections: [
    { id: "home", label: "Home", to: "/" },
    { id: "services", label: "Services", to: "/services", also: ["shop"], links: [{ id: "services.web", label: "Websites", to: "/services/websites" }] },
    { id: "blog", label: "Blog", to: "/blog", also: ["shop"], links: [{ id: "blog.tags", label: "Tags", to: "/blog/tag" }] },
  ],
  places: [{ id: "shop", label: "Shop", href: "https://example.test/shop" }],
  cta: { label: "Contact", to: "/contact" },
};

let hover = false;
let narrow = false;
let onWidth: (() => void) | undefined;
beforeEach(() => {
  hover = narrow = false;
  window.matchMedia = ((q: string) => ({
    get matches() {
      return (q.includes("hover: hover") && hover) || (q.includes("max-width: 599") && narrow);
    },
    addEventListener(_: string, f: () => void) { onWidth = f; },
    removeEventListener() {},
  })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const built = (path = "/services") => {
  document.body.innerHTML = renderToStaticMarkup(<SectionMenu menu={MENU} currentPath={path} />);
  return document.querySelector("nav")!;
};
const q = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const shownGroups = () => [...document.querySelectorAll("[data-shown]")].map((g) => g.getAttribute("data-list-for") ?? "places:" + g.getAttribute("data-places-for"));

describe("enhance on a built page", () => {
  test("before the script nothing is inert, shown or marked as taken over, and Close waits for it", () => {
    built();
    expect(q(".gw-menu").hasAttribute("data-enhanced")).toBe(false);
    expect(q(".gw-menu-panel").hasAttribute("inert")).toBe(false);
    expect(document.querySelector("[data-shown]")).toBeNull();
    expect(q("[data-places-for='services']").dataset.current).toBe("true");
    expect(q("[data-places-for='blog']").dataset.current).toBeUndefined();
  });

  test("it is found by data-enhance; a second call adds nothing; off puts the plain menu back", () => {
    built();
    const off = enhanceSectionMenus();
    const again = enhanceSectionMenu(q("nav"));
    expect(enhanceSectionMenu(q("nav"))).toBe(again);
    q("summary").click();
    expect(q(".gw-menu-panel").dataset.open).toBe("true");
    q(".gw-menu-close").click();
    off();
    expect(q(".gw-menu").hasAttribute("data-enhanced")).toBe(false);
    expect(q(".gw-menu-panel").hasAttribute("inert")).toBe(false);
    expect(q("summary").hasAttribute("aria-expanded")).toBe(false);
    expect(q<HTMLDetailsElement>("details").open).toBe(false);
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    q("summary").dispatchEvent(click);
    expect(click.defaultPrevented).toBe(false);
    enhanceSectionMenus();
    expect(q(".gw-menu").hasAttribute("data-enhanced")).toBe(true);
  });

  test("off and on again (StrictMode) keeps a panel the visitor had open", () => {
    built();
    q<HTMLDetailsElement>("details").open = true;
    enhanceSectionMenu(q("nav"))();
    expect(q<HTMLDetailsElement>("details").open).toBe(true);
    enhanceSectionMenu(q("nav"));
    expect(q(".gw-menu-panel").dataset.open).toBe("true");
  });

  test("the shown pages and places follow the preview; the places column hides where there are none", () => {
    built("/services");
    enhanceSectionMenus();
    q("summary").click();
    expect(shownGroups()).toEqual(["services", "places:services"]);
    q("[data-section='blog']").focus();
    expect(shownGroups()).toEqual(["blog", "places:blog"]);
    q("[data-section='home']").focus();
    expect(shownGroups()).toEqual(["home"]);
    expect(q(".gw-menu-places").hidden).toBe(true);
  });

  test("crossing the phone width while open shows your own section's pages", () => {
    built("/services");
    enhanceSectionMenus();
    q("summary").click();
    q("[data-section='blog']").focus();
    narrow = true;
    onWidth!();
    expect(shownGroups()).toEqual(["services", "places:services"]);
  });

  test("leaving the sections column before 120 ms cancels the preview", () => {
    vi.useFakeTimers();
    built("/services");
    enhanceSectionMenus();
    q("summary").click();
    q("[data-section='blog']").dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    q("[data-section='blog']").dispatchEvent(new MouseEvent("pointerout", { bubbles: true, relatedTarget: document.body }));
    vi.advanceTimersByTime(500);
    expect(shownGroups()).toEqual(["services", "places:services"]);
  });

  test("it says what happened with two events, and never writes the address", () => {
    const root = built("/services");
    enhanceSectionMenus();
    const seen: unknown[] = [];
    for (const n of ["gw-menu-open", "gw-menu-navigate"]) root.addEventListener(n, (e) => seen.push((e as CustomEvent).detail));
    const before = window.location.href;
    q("summary").click();
    q(".gw-menu-cta").addEventListener("click", (e) => e.preventDefault());
    q(".gw-menu-cta").click();
    expect(seen).toEqual([{ open: true }, { open: false }, { id: "cta" }]);
    expect(window.location.href).toBe(before);
  });
});

describe("in a React web app", () => {
  test("StrictMode takes over once; ref shows and closes; a new path closes and moves 'You are here'", () => {
    const ref = createRef<SectionMenuHandle>();
    const onNavigate = vi.fn();
    const onOpenChange = vi.fn();
    const el = (path: string) => (
      <StrictMode>
        <SectionMenu ref={ref} menu={MENU} currentPath={path} onNavigate={onNavigate} onOpenChange={onOpenChange} />
      </StrictMode>
    );
    const { rerender } = render(el("/services"));
    ref.current!.show();
    expect(q(".gw-menu-panel").dataset.open).toBe("true");
    expect(onOpenChange.mock.calls).toEqual([[true]]);
    rerender(el("/blog/x"));
    expect(q(".gw-menu-panel").dataset.open).toBe("false");
    expect(q("[data-current][data-section]").dataset.section).toBe("blog");
    expect(q("summary").textContent).toBe("Blog");
    ref.current!.show();
    expect(shownGroups()).toEqual(["blog", "places:blog"]);
    q("[data-option='blog.tags']").addEventListener("click", (e) => e.preventDefault());
    q("[data-option='blog.tags']").click();
    expect(onNavigate).toHaveBeenCalledWith(MENU.sections[2]!.links![0]);
    ref.current!.show();
    ref.current!.close();
    expect(q(".gw-menu-panel").dataset.open).toBe("false");
    expect(document.activeElement).toBe(q("summary"));
  });

  test("the headings' level is the host's", () => {
    render(<SectionMenu menu={MENU} currentPath="/" headingLevel={3} />);
    expect(document.querySelector("h2")).toBeNull();
    expect(document.querySelector("h3")).not.toBeNull();
    expect(document.querySelector("h4")).not.toBeNull();
  });
});
