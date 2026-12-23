// Ported from web-units/section-menu.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { mount, type VueWrapper } from "../test/vue-shim";
import { nextTick } from "../test/vue-shim";
import { SectionMenu } from "./index";
import type { WebMenu, WebMenuSection } from "./menu";

const MENU: WebMenu = {
  sections: [
    { id: "home", label: "Home", to: "/" },
    { id: "services", label: "Services", to: "/services", also: ["docs"], links: [
      { id: "services.web", label: "Websites", to: "/services/websites" },
      { id: "services.soon", label: "Training", to: "/services/training", coming: true },
    ] },
  ],
  places: [{ id: "docs", label: "Docs", href: "https://example.net/docs", coming: true }],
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

describe("coming", () => {
  test("a section cannot be named as coming (type check)", () => {
    // @ts-expect-error a section has no `coming` ()
    const bad: WebMenuSection = { id: "shop", label: "Shop", coming: true, links: [] };
    expect(bad.id).toBe("shop");
  });

  test("a coming page or place is not a live link, in the server HTML or after the script", async () => {
    const { renderToString } = await import("../test/vue-shim");
    const { createSSRApp } = await import("../test/vue-shim");
    const html = await renderToString(createSSRApp(SectionMenu, { menu: MENU, currentPath: "/services" }));
    expect(html).toContain('href="/services/websites"');
    expect(html).not.toContain('href="/services/training"');
    expect(html).not.toContain('href="https://example.net/docs"');
    wrapper = mount(SectionMenu, { props: { menu: MENU, currentPath: "/services" }, attachTo: document.body });
    await nextTick();
    await nextTick();
    expect(document.querySelector("a[href='/services/training']")).toBeNull();
    expect(document.querySelector("a[href='https://example.net/docs']")).toBeNull();
    const docs = document.querySelector<HTMLElement>("[data-option='docs']")!;
    expect(docs.getAttribute("aria-disabled")).toBe("true");
    expect(docs.textContent).toContain("Coming");
  });
});
