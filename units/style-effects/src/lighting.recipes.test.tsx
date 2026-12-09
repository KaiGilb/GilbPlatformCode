import { afterEach, describe, expect, test, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { loadPreviews, stylesIn } from "./index";
import { attach as spotlight } from "./recipes/spotlight/behavior.js";
import { attach as typewriter } from "./recipes/typewriter/behavior.js";
import { attach as scramble } from "./recipes/text-scramble/behavior.js";
import { attach as countUp } from "./recipes/count-up/behavior.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each(["lighting", "typography"] as const)("%s previews", (category) => {
  const ids = stylesIn(category).map((s) => s.id);

  test("there is a preview for every entry", async () => {
    expect(Object.keys(await loadPreviews(category)).sort()).toEqual([...ids].sort());
  });

  test.each(ids)("%s renders with and without reduced motion, with its own class", async (id) => {
    const map = await loadPreviews(category);
    for (const reducedMotion of [false, true]) {
      const { container, unmount } = render(map[id]!({ values: {}, reducedMotion }));
      const root = container.firstElementChild as HTMLElement;
      expect(root.getAttribute("data-style-id")).toBe(id);
      expect(root.className).toContain(reducedMotion ? "se-preview--still" : "se-preview");
      expect(container.innerHTML).toContain(`se-${id}`);
      expect(container.innerHTML).not.toMatch(/<img|url\(/);
      unmount();
    }
  });

  test.each(ids)("%s unmounts cleanly after its timers have run", async (id) => {
    vi.useFakeTimers();
    const map = await loadPreviews(category);
    const { unmount } = render(map[id]!({ values: {}, reducedMotion: false }));
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

function host(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

function spies(el: HTMLElement) {
  return { add: vi.spyOn(el, "addEventListener"), remove: vi.spyOn(el, "removeEventListener") };
}

describe("behavior.js of the lighting and typography recipes", () => {
  test("spotlight: attach then detach leaves no listeners, and the pointer sets the custom properties", () => {
    const el = host('<div class="se-spotlight"></div>');
    const s = spies(el);
    const detach = spotlight(el);
    el.dispatchEvent(new MouseEvent("pointermove", { clientX: 10, clientY: 12 }));
    expect(el.querySelector<HTMLElement>(".se-spotlight")?.style.getPropertyValue("--se-spotlight-x")).toBe("10px");
    detach();
    const added = s.add.mock.calls.map((c) => c[0]).sort();
    expect(s.remove.mock.calls.map((c) => c[0]).sort()).toEqual(added);
    expect(added.length).toBeGreaterThan(0);
    expect(el.querySelector<HTMLElement>(".se-spotlight")?.style.getPropertyValue("--se-spotlight-x")).toBe("");
  });

  test("typewriter: types, then detach restores the text and stops the timer", () => {
    vi.useFakeTimers();
    const el = host("<p>Plan your week</p>").firstElementChild as HTMLElement;
    const detach = typewriter(el, { speed: 50 });
    vi.advanceTimersByTime(200);
    expect(el.querySelector(".se-typewriter__text")?.textContent).toBe("Plan");
    expect(el.querySelector(".se-typewriter__sr")?.textContent).toBe("Plan your week");
    detach();
    expect(el.textContent).toBe("Plan your week");
    expect(vi.getTimerCount()).toBe(0);
  });

  test("text-scramble: settles into the real text, detach restores it and stops the timer", () => {
    vi.useFakeTimers();
    const el = host("<p>Plan</p>").firstElementChild as HTMLElement;
    const detach = scramble(el);
    expect(el.querySelector(".se-text-scramble__text")?.textContent).toHaveLength(4);
    vi.advanceTimersByTime(2000);
    expect(el.querySelector(".se-text-scramble__text")?.textContent).toBe("Plan");
    expect(vi.getTimerCount()).toBe(0);
    detach();
    expect(el.textContent).toBe("Plan");
  });

  test("count-up: counts to the final number, detach restores the text and stops the timer", () => {
    vi.useFakeTimers();
    const el = host('<div><b data-count="1240">1,240</b></div>').firstElementChild as HTMLElement;
    const detach = countUp(el, { duration: 300 });
    expect(el.querySelector("[aria-hidden]")?.textContent).toBe("0");
    vi.advanceTimersByTime(400);
    expect(el.querySelector("[aria-hidden]")?.textContent).toBe((1240).toLocaleString());
    expect(vi.getTimerCount()).toBe(0);
    detach();
    expect(el.textContent).toBe("1,240");
  });

  test("count-up waits for the element to come into view when IntersectionObserver exists, and disconnects on detach", () => {
    const disconnect = vi.fn();
    vi.stubGlobal("IntersectionObserver", vi.fn(() => ({ observe: vi.fn(), disconnect, unobserve: vi.fn() })));
    const el = host('<div><b data-count="9">9</b></div>').firstElementChild as HTMLElement;
    countUp(el)();
    expect(disconnect).toHaveBeenCalled();
  });

  test.each([
    ["spotlight", spotlight],
    ["typewriter", typewriter],
    ["text-scramble", scramble],
    ["count-up", countUp],
  ] as const)("%s does nothing under reduced motion", (_name, attach) => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));
    vi.useFakeTimers();
    const el = host('<div class="se-spotlight"><b data-count="5">5</b></div>').firstElementChild as HTMLElement;
    const before = el.outerHTML;
    const s = spies(el);
    const detach = attach(el);
    vi.advanceTimersByTime(3000);
    expect(el.outerHTML).toBe(before);
    expect(s.add).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    detach();
  });
});
