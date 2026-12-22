// Ported from web-units/section-menu.
import { afterEach, describe, expect, test } from "vitest";
import { createSSRApp, nextTick } from "../test/vue-shim";
type App = ReturnType<typeof createSSRApp>;
import { renderToString } from "../test/vue-shim";
import { SectionMenu } from "./index";
import type { WebMenu } from "./menu";

const MENU: WebMenu = {
  sections: [
    { id: "home", label: "Home", to: "/" },
    { id: "services", label: "Services", to: "/services", links: [{ id: "services.web", label: "Websites", to: "/services/websites" }] },
    { id: "about", label: "About", to: "/about" },
  ],
};
window.matchMedia = ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
let app: App | undefined;
afterEach(() => { app?.unmount(); app = undefined; document.body.innerHTML = ""; });

async function hydrate() {
  const html = await renderToString(createSSRApp(SectionMenu, { menu: MENU, currentPath: "/about" }));
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.appendChild(root);
  app = createSSRApp(SectionMenu, { menu: MENU, currentPath: "/about" });
  app.mount(root);
  await nextTick(); await nextTick();
  return root;
}

describe("QA12 gaps: web SectionMenu, <details> opened by the engine after takeover", () => {
  test("the engine opening <details> (fragment navigation into the panel) leaves the button's state true", async () => {
    const root = await hydrate();
    const d = root.querySelector<HTMLDetailsElement>("details")!;
    const t = root.querySelector<HTMLElement>("[data-testid='section-menu-trigger']")!;
    const panel = root.querySelector<HTMLElement>("[data-testid='section-menu-panel']")!;
    expect(d.open).toBe(false);
    const toggled = new Promise((ok) => d.addEventListener("toggle", ok, { once: true }));
    d.open = true;
    await toggled;
    await nextTick(); await nextTick();
    const menuOpen = panel.getAttribute("data-open") === "true";
    // Either the menu adopts the open (and says so), or <details> is shut again: never "closed, but expanded".
    expect(d.open).toBe(menuOpen);
    expect(t.getAttribute("aria-expanded")).toBe(menuOpen ? "true" : "false");
  });

  // The fade : 90 ms in and out, as the app menu; reduced motion: no fade, <details> shuts at once.
  test("closing fades for 90 ms: the panel is inert at once, <details> closes after the fade", async () => {
    const root = await hydrate();
    const d = root.querySelector<HTMLDetailsElement>("details")!;
    const t = root.querySelector<HTMLElement>("[data-testid='section-menu-trigger']")!;
    const panel = root.querySelector<HTMLElement>("[data-testid='section-menu-panel']")!;
    t.click();
    await nextTick(); await nextTick();
    expect(d.open).toBe(true);
    await new Promise((ok) => setTimeout(ok, 650)); // past the hover-click grace
    root.querySelector<HTMLElement>("[data-testid='section-menu-close']")!.click();
    await nextTick(); await nextTick();
    expect(panel.getAttribute("data-open")).toBe("false");
    expect(panel.hasAttribute("inert")).toBe(true);
    expect(panel.hasAttribute("data-closing")).toBe(true);
    expect(d.open).toBe(true);
    await new Promise((ok) => setTimeout(ok, 130));
    await nextTick();
    expect(panel.hasAttribute("data-closing")).toBe(false);
    expect(d.open).toBe(false);
  });

  test("under reduced motion closing does not fade: <details> closes at once", async () => {
    const before = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("prefers-reduced-motion"), media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia;
    try {
      const root = await hydrate();
      const d = root.querySelector<HTMLDetailsElement>("details")!;
      root.querySelector<HTMLElement>("[data-testid='section-menu-trigger']")!.click();
      await nextTick(); await nextTick();
      root.querySelector<HTMLElement>("[data-testid='section-menu-close']")!.click();
      await nextTick(); await nextTick();
      expect(d.open).toBe(false);
      expect(root.querySelector("[data-testid='section-menu-panel']")!.hasAttribute("data-closing")).toBe(false);
    } finally {
      window.matchMedia = before;
    }
  });
});
