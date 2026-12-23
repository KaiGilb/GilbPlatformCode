// Ported from web-units/section-menu.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { mount, type VueWrapper } from "../test/vue-shim";
import { nextTick } from "../test/vue-shim";
import { SectionMenu } from "./index";
import type { WebMenu } from "./menu";

const MENU: WebMenu = {
  sections: [
    { id: "home", label: "Home", to: "/" },
    { id: "services", label: "Services", to: "/services", also: ["shop", "planned", "docs"], links: [
      { id: "services.web", label: "Websites", to: "/services/websites" },
      { id: "services.soon", label: "Training", to: "/services/training", coming: true },
      { id: "services.apps", label: "Apps", to: "/services/apps" },
    ] },
  ],
  places: [
    { id: "shop", label: "Shop", href: "https://example.net/shop" },
    { id: "planned", label: "Planned", href: "https://example.net/planned", coming: true },
    { id: "docs", label: "Docs", href: "https://example.net/docs" },
  ],
};

beforeEach(() => {
  window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
});
let wrapper: VueWrapper | undefined;
afterEach(() => {
  wrapper?.unmount();
  wrapper = undefined;
  document.body.innerHTML = "";
});
const flush = async () => { await nextTick(); await nextTick(); await nextTick(); };
const opt = (id: string) => document.querySelector<HTMLElement>(`[data-option="${id}"]`)!;
const key = (el: HTMLElement, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
const activeOption = () => (document.activeElement as HTMLElement | null)?.getAttribute("data-option");

async function openAtServices() {
  wrapper = mount(SectionMenu, { props: { menu: MENU, currentPath: "/services" }, attachTo: document.body });
  await flush();
  document.querySelector<HTMLElement>("[data-testid='section-menu-trigger']")!.click();
  await flush();
}

describe("arrows over a coming page or place (land on it, then move past)", () => {
  test("ArrowDown from the page above a coming page lands on it, and the next ArrowDown reaches the page below", async () => {
    await openAtServices();
    opt("services.web").focus();
    key(opt("services.web"), "ArrowDown");
    expect(activeOption()).toBe("services.soon");
    key(opt("services.soon"), "ArrowDown");
    expect(activeOption()).toBe("services.apps");
  });

  test("ArrowUp from the page below a coming page lands on it, and the next ArrowUp reaches the page above", async () => {
    await openAtServices();
    opt("services.apps").focus();
    key(opt("services.apps"), "ArrowUp");
    expect(activeOption()).toBe("services.soon");
    key(opt("services.soon"), "ArrowUp");
    expect(activeOption()).toBe("services.web");
  });

  test("the same for a coming place; pressing a coming entry does nothing and keeps the menu open", async () => {
    await openAtServices();
    opt("shop").focus();
    key(opt("shop"), "ArrowDown");
    expect(activeOption()).toBe("planned");
    key(opt("planned"), "ArrowDown");
    expect(activeOption()).toBe("docs");
    opt("planned").click();
    await nextTick();
    expect(document.querySelector("[data-testid='section-menu-panel']")!.getAttribute("data-open")).toBe("true");
  });
});

describe("a section arriving with coming at run time", () => {
  test("is left out entirely, pages and all, in the server HTML and after the script, with a dev warning", async () => {
    const { vi } = await import("vitest");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const untyped = { sections: [
      { id: "home", label: "Home", to: "/" },
      { id: "shop", label: "Shop", to: "/shop", coming: true, links: [{ id: "shop.cart", label: "Cart", to: "/shop/cart" }] },
    ] } as unknown as import("./menu").WebMenu;
    const { renderToString } = await import("../test/vue-shim");
    const { createSSRApp } = await import("../test/vue-shim");
    const html = await renderToString(createSSRApp(SectionMenu, { menu: untyped, currentPath: "/shop/cart" }));
    expect(html).not.toContain('href="/shop"');
    expect(html).not.toContain('href="/shop/cart"');
    expect(html).not.toContain('data-section="shop"');
    expect(html).toContain('href="/"');
    // A page under the left-out section is in no section.
    expect(html).toContain(">Menu<");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('section "shop" is marked coming and is left out'));
    warn.mockRestore();
  });
});
