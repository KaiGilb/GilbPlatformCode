import { describe, expect, test } from "vitest";
import { render } from "@testing-library/react";
import { CATEGORIES, loadPreviews, stylesIn } from "./index";

const visualIds = stylesIn("visual").map((s) => s.id);

describe("previews", () => {
  test("the Visual Styles have exactly the 13 previews", async () => {
    const map = await loadPreviews("visual");
    expect(Object.keys(map).sort()).toEqual([...visualIds].sort());
  });

  test("the Basics have no previews; every category loads a map whose keys are its own entries", async () => {
    expect(await loadPreviews("basics")).toEqual({});
    for (const c of CATEGORIES) {
      const own = stylesIn(c.id).map((s) => s.id);
      for (const k of Object.keys(await loadPreviews(c.id))) expect(own, `${k} in ${c.id}`).toContain(k);
    }
  });

  test.each(visualIds)("%s renders with its data-style-id and its recipe class", async (id) => {
    const map = await loadPreviews("visual");
    const Preview = map[id];
    expect(Preview).toBeDefined();
    const { container, unmount } = render(Preview!({ values: {}, reducedMotion: false }));
    const root = container.firstElementChild as HTMLElement;
    expect(root.getAttribute("data-style-id")).toBe(id);
    expect(root.className).toContain("se-preview");
    expect(container.innerHTML).toContain(`se-${id}`);
    expect(container.innerHTML).not.toMatch(/<img|url\(/);
    unmount();
  });

  test.each(visualIds)("%s renders with reducedMotion and stops its preview motion", async (id) => {
    const map = await loadPreviews("visual");
    const { container } = render(map[id]!({ values: {}, reducedMotion: true }));
    expect((container.firstElementChild as HTMLElement).className).toContain("se-preview--still");
  });

  test("choices flow in as the recipe's custom properties, a range with its unit", async () => {
    const map = await loadPreviews("visual");
    const { container } = render(map["glassmorphism"]!({ values: { blur: "24", tint: "50" }, reducedMotion: false }));
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.getPropertyValue("--se-glassmorphism-blur")).toBe("24px");
    expect(root.style.getPropertyValue("--se-glassmorphism-tint")).toBe("50%");
  });

  test("a missing choice takes its default; a colour is passed as is", async () => {
    const map = await loadPreviews("visual");
    const { container } = render(map["duotone"]!({ values: { shadow: "#102030" }, reducedMotion: false }));
    const root = container.firstElementChild as HTMLElement;
    expect(root.style.getPropertyValue("--se-duotone-shadow")).toBe("#102030");
    expect(root.style.getPropertyValue("--se-duotone-highlight")).toBe("#f4c7a1");
  });
});
