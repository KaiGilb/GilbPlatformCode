// Extra tests for the 18 styles added to mouse, scrolling, layout and ux (S13 part b): the two behaviours clean up, and every preview renders.
import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { loadPreviews, stylesIn } from "./index";
import { attach as attachSpy } from "./recipes/scroll-spy-nav/behavior.js";
import { attach as attachCopy } from "./recipes/copy-feedback/behavior.js";

const NEW = {
  mouse: ["link-underline-grow", "fill-sweep-button", "dim-siblings-hover", "press-squish"],
  scrolling: ["stuck-header-shadow", "scroll-edge-fade", "scroll-spy-nav", "stacked-cards"],
  layout: ["container-query-cards", "subgrid-rows", "app-shell-sidebar", "overlap-collage"],
  ux: ["auto-grow-textarea", "anchor-menu", "branded-controls", "copy-feedback", "inline-validation", "segmented-control"],
} as const;

function stubMotion(reduce: boolean) {
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  // @ts-expect-error the test removes its own stub
  delete window.matchMedia;
});

describe.each(Object.entries(NEW))("new %s styles", (cat, ids) => {
  test.each(ids)("%s is an entry, has a preview, and renders still and live with every choice at its default", async (id) => {
    expect(stylesIn(cat as keyof typeof NEW).map((s) => s.id)).toContain(id);
    const map = await loadPreviews(cat as keyof typeof NEW);
    for (const reducedMotion of [false, true]) {
      stubMotion(reducedMotion);
      vi.useFakeTimers();
      const { container, unmount } = render(map[id]!({ values: {}, reducedMotion }));
      expect(container.innerHTML).toContain(`se-${id}`);
      vi.advanceTimersByTime(5000);
      unmount();
      vi.useRealTimers();
    }
  });
});

describe("scroll-spy-nav behavior.js", () => {
  function page() {
    const root = document.createElement("div");
    root.innerHTML = `<nav><a href="#a1">A</a><a href="#b1">B</a></nav><section id="a1">a</section><section id="b1">b</section>`;
    document.body.appendChild(root);
    return root;
  }
  test("marks the visible section's link, and detach removes the observer and the mark", () => {
    stubMotion(false);
    const observe = vi.fn();
    const disconnect = vi.fn();
    let cb: (e: unknown[]) => void = () => {};
    vi.stubGlobal("IntersectionObserver", class { constructor(f: (e: unknown[]) => void) { cb = f; } observe = observe; disconnect = disconnect; });
    const root = page();
    const nav = root.querySelector("nav")!;
    const detach = attachSpy(nav);
    expect(observe).toHaveBeenCalledTimes(2);
    cb([{ isIntersecting: true, target: root.querySelector("#b1") }]);
    expect(nav.querySelectorAll("[aria-current]")).toHaveLength(1);
    expect(nav.querySelector('[href="#b1"]')!.getAttribute("aria-current")).toBe("location");
    detach();
    expect(disconnect).toHaveBeenCalled();
    expect(nav.querySelector("[aria-current]")).toBeNull();
    root.remove();
  });
  test("does nothing without IntersectionObserver", () => {
    stubMotion(false);
    const root = page();
    expect(() => attachSpy(root.querySelector("nav")!)()).not.toThrow();
    root.remove();
  });
});

describe("copy-feedback behavior.js", () => {
  function setup() {
    const root = document.createElement("div");
    root.innerHTML = `<button class="se-copy-feedback" data-se-copy="CODE"><span>Copy</span></button>`;
    document.body.appendChild(root);
    return root;
  }
  test("copies on click, shows the state for the hold time, then clears it", async () => {
    stubMotion(false);
    const write = vi.fn(() => Promise.resolve());
    const root = setup();
    const btn = root.querySelector("button")!;
    const detach = attachCopy(root, { write, hold: 1500 });
    vi.useFakeTimers();
    btn.querySelector("span")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(write).toHaveBeenCalledWith("CODE");
    expect(btn.getAttribute("data-se-state")).toBe("copied");
    expect(root.querySelector('[role="status"]')!.textContent).toBe("Copied");
    await vi.advanceTimersByTimeAsync(1600);
    expect(btn.hasAttribute("data-se-state")).toBe(false);
    detach();
    root.remove();
  });
  test("detach removes the listener, the status line and any pending timer", async () => {
    stubMotion(true);
    const add = vi.spyOn(HTMLElement.prototype, "addEventListener");
    const remove = vi.spyOn(HTMLElement.prototype, "removeEventListener");
    const write = vi.fn(() => Promise.resolve());
    const root = setup();
    const detach = attachCopy(root, { write });
    expect(root.getAttribute("data-se-calm")).toBe("");
    detach();
    expect(remove.mock.calls.map((c) => c[0])).toEqual(add.mock.calls.map((c) => c[0]));
    expect(root.querySelector('[role="status"]')).toBeNull();
    root.querySelector("button")!.click();
    expect(write).not.toHaveBeenCalled();
    root.remove();
  });
});
