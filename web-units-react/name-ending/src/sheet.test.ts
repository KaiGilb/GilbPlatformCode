// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

const css = readFileSync(new URL("./ending.css", import.meta.url), "utf8");

describe("the style sheet", () => {
  test("the action has its own row, and from 60rem at least 40 % of it, the facts beside", () => {
    expect(css).toContain(".gw-ending-act { flex: 1 0 100%;");
    const wide = css.slice(css.indexOf("@container (min-width: 60rem)"), css.indexOf("the name along the foot"));
    expect(Number(/\.gw-ending-act \{ flex: 0 0 (\d+)%/.exec(wide)?.[1])).toBeGreaterThanOrEqual(40);
    expect(wide).toContain(".gw-ending-facts { flex: 1 1 0;");
    expect(css).not.toContain("15rem");
    // A site's own full-width override must still wrap.
    expect(wide).not.toContain("nowrap");
    expect(css).toContain("font-size: clamp(1.75rem, 1rem + 3.2cqw, 4.5rem)");
  });
  test("the title takes the display face's capitals", () => {
    expect(css).toContain(":where(.gw-ending-title) { text-transform: var(--gw-display-case, none); }");
  });
  test("small captions grow on a computer", () => {
    expect(css.split("font-size: clamp(0.875rem, 0.8rem + 0.25cqw, 1.125rem)").length - 1).toBe(2);
    expect(css).not.toMatch(/font-size: 0\.8[0-9]*rem/);
  });
});
