import { describe, expect, test } from "vitest";
import { render } from "@testing-library/react";
import { loadPreviews, stylesIn } from "./index";

describe.each(["backgrounds", "data"] as const)("%s previews", (category) => {
  const ids = stylesIn(category).map((s) => s.id);

  test("there is exactly one preview per entry", async () => {
    expect(Object.keys(await loadPreviews(category)).sort()).toEqual([...ids].sort());
  });

  test.each(ids)("%s renders with and without reduced motion, with its recipe class", async (id) => {
    const map = await loadPreviews(category);
    for (const reducedMotion of [false, true]) {
      const { container, unmount } = render(map[id]!({ values: {}, reducedMotion }));
      const root = container.firstElementChild as HTMLElement;
      expect(root.getAttribute("data-style-id")).toBe(id);
      expect(root.className.includes("se-preview--still")).toBe(reducedMotion);
      expect(container.innerHTML).toContain(`se-${id}`);
      expect(container.innerHTML).not.toMatch(/<img|url\(/);
      unmount();
    }
  });

  test.each(ids)("%s passes every choice on as its custom property", async (id) => {
    const entry = stylesIn(category).find((s) => s.id === id)!;
    const map = await loadPreviews(category);
    const { container } = render(map[id]!({ values: {}, reducedMotion: false }));
    const root = container.firstElementChild as HTMLElement;
    for (const c of entry.choices) {
      const want = c.kind === "range" ? `${c.default}${c.unit}` : c.default;
      expect(root.style.getPropertyValue(`--se-${id}-${c.id}`), c.id).toBe(want);
    }
  });
});
