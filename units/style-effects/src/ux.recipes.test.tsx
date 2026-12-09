import { afterEach, describe, expect, test, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { loadPreviews, stylesIn } from "./index";

const ids = stylesIn("ux").map((s) => s.id);
const BEHAVIORS: Record<string, { root: string; options?: Record<string, unknown> }> = {
  "command-palette": { root: ".se-command-palette" },
  "drag-and-drop": { root: ".se-drag-and-drop" },
  autocomplete: { root: ".se-autocomplete", options: { items: ["Monday"] } },
  debounce: { root: ".se-debounce" },
  "inline-editing": { root: ".se-inline-editing" },
  "undo-pattern": { root: ".se-undo-pattern" },
  "long-press": { root: ".se-long-press" },
  "rubber-banding": { root: ".se-rubber-banding" },
  "coyote-time": { root: ".se-pv-ux-wrap" },
  "keyboard-shortcuts": { root: ".se-keyboard-shortcuts" },
};

function stubMotion(reduce: boolean) {
  window.matchMedia = ((q: string) => ({ matches: reduce && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  // @ts-expect-error the test removes its own stub
  delete window.matchMedia;
});

describe("ux previews", () => {
  test("the map holds exactly the ux entries", async () => {
    expect(Object.keys(await loadPreviews("ux")).sort()).toEqual([...ids].sort());
  });

  test.each(ids)("%s renders, and unmounts, with reducedMotion false and true", async (id) => {
    const map = await loadPreviews("ux");
    for (const reducedMotion of [false, true]) {
      stubMotion(reducedMotion);
      vi.useFakeTimers();
      const { container, unmount } = render(map[id]!({ values: {}, reducedMotion }));
      const root = container.firstElementChild as HTMLElement;
      expect(root.getAttribute("data-style-id")).toBe(id);
      expect(root.className.includes("se-preview--still")).toBe(reducedMotion);
      expect(container.innerHTML).toContain(`se-${id}`);
      expect(container.innerHTML).not.toMatch(/<img|url\(/);
      vi.advanceTimersByTime(6000);
      unmount();
      vi.advanceTimersByTime(6000);
      vi.useRealTimers();
    }
  });
});

describe("ux behavior.js", () => {
  test.each(Object.keys(BEHAVIORS))("%s: attach then detach leaves no listener or observer behind", async (id) => {
    stubMotion(false);
    const { attach } = (await import(`./recipes/${id}/behavior.js`)) as { attach: (r: Element, o?: object) => () => void };
    const map = await loadPreviews("ux");
    const { container } = render(map[id]!({ values: {}, reducedMotion: true }));
    const root = container.querySelector(BEHAVIORS[id]!.root) as HTMLElement;
    expect(root, id).toBeTruthy();
    const added: [unknown, string, unknown][] = [];
    const removed: [unknown, string, unknown][] = [];
    const add = vi.spyOn(EventTarget.prototype, "addEventListener").mockImplementation(function (this: unknown, t: string, f: unknown) { added.push([this, t, f]); });
    const rem = vi.spyOn(EventTarget.prototype, "removeEventListener").mockImplementation(function (this: unknown, t: string, f: unknown) { removed.push([this, t, f]); });
    const disconnect = vi.spyOn(MutationObserver.prototype, "disconnect");
    const detach = attach(root, BEHAVIORS[id]!.options);
    expect(typeof detach).toBe("function");
    detach();
    expect(added.length + disconnect.mock.calls.length, `${id}: it listens to something`).toBeGreaterThan(0);
    add.mockRestore();
    rem.mockRestore();
    for (const a of added) expect(removed.some((r) => r[0] === a[0] && r[1] === a[1] && r[2] === a[2]), `${id}: ${a[1]} was not removed`).toBe(true);
    if (id === "coyote-time") expect(disconnect).toHaveBeenCalled();
  });

  test.each(Object.keys(BEHAVIORS))("%s: under reduced motion it still attaches and detaches cleanly, and starts no animation", async (id) => {
    stubMotion(true);
    const { attach } = (await import(`./recipes/${id}/behavior.js`)) as { attach: (r: Element, o?: object) => () => void };
    const map = await loadPreviews("ux");
    const { container } = render(map[id]!({ values: {}, reducedMotion: true }));
    const root = container.querySelector(BEHAVIORS[id]!.root) as HTMLElement;
    const raf = vi.spyOn(window, "requestAnimationFrame");
    const detach = attach(root, BEHAVIORS[id]!.options);
    expect(raf).not.toHaveBeenCalled();
    if (id === "rubber-banding") expect(root.getAttribute("data-pulling")).toBeNull();
    detach();
  });
});
