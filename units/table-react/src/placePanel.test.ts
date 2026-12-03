// Spec: GilbApp table view step 4.8, batch E1 (T9-7): the open "+" panel must not cover the blank row of a short table when there is room
// to put it elsewhere (above the header, or to the side); when there is none it stays below the button and says it covers.
// REAL: the pure placing function with box numbers (jsdom cannot measure a layout).
import { describe, expect, test } from "vitest";
import { placePanel, type Box } from "./placePanel";

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, right: left + width, bottom: top + height });
const VIEW = { width: 1280, height: 800 };
const PANEL = { width: 340, height: 200 };
/** The "+" at the right end of a header 32 px high, the table starting at `top`. */
const plusAt = (top: number) => box(900, top, 28, 26);
const covers = (p: { top: number; left: number }, avoid: Box) =>
  p.left < avoid.right && p.left + PANEL.width > avoid.left && p.top < avoid.bottom && p.top + PANEL.height > avoid.top;

describe("T9-7 placePanel", () => {
  test("P1 no blank row to avoid: below the button, as before", () => {
    const r = placePanel({ button: plusAt(120), panel: PANEL, viewport: VIEW, avoid: null });
    expect(r).toMatchObject({ top: 120 + 26 + 4, where: "below", covers: false });
    expect(r.left).toBe(900 + 28 - 340);
  });
  test("P2 the blank row is well below the panel: stays below", () => {
    const avoid = box(100, 600, 828, 36);
    const r = placePanel({ button: plusAt(120), panel: PANEL, viewport: VIEW, avoid });
    expect(r.where).toBe("below");
    expect(r.covers).toBe(false);
  });
  test("P3 a short table: the blank row is under the header, the panel would cover it: it goes above the header when there is room", () => {
    const avoid = box(100, 152, 828, 36);
    const r = placePanel({ button: plusAt(420), panel: PANEL, viewport: VIEW, avoid });
    expect(r.where).toBe("below"); // the table is far from the blank row here: nothing to avoid
    const near = placePanel({ button: plusAt(420), panel: PANEL, viewport: VIEW, avoid: box(100, 452, 828, 36) });
    expect(near.where).toBe("above");
    expect(near.top + PANEL.height).toBeLessThanOrEqual(420 - 4);
    expect(covers(near, box(100, 452, 828, 36))).toBe(false);
    expect(near.covers).toBe(false);
  });
  test("P4 no room above the header (the table is at the top of the page): to the side of the blank row", () => {
    const avoid = box(20, 40, 700, 36); // the table is 700 wide; the "+" is its last header cell
    const button = box(690, 8, 28, 26);
    const r = placePanel({ button, panel: PANEL, viewport: VIEW, avoid });
    expect(r.where).toBe("right");
    expect(r.left).toBeGreaterThanOrEqual(avoid.right);
    expect(r.left + PANEL.width).toBeLessThanOrEqual(VIEW.width - 8);
    expect(covers(r, avoid)).toBe(false);
    expect(r.covers).toBe(false);
  });
  test("P5 no room above and none at either side: stays below the button and says it covers", () => {
    const avoid = box(8, 40, 1264, 36);
    const button = box(1200, 8, 28, 26);
    const r = placePanel({ button, panel: PANEL, viewport: VIEW, avoid });
    expect(r).toMatchObject({ where: "below", covers: true, top: 8 + 26 + 4 });
  });
  test("P6 room only on the left of the table", () => {
    const avoid = box(700, 40, 560, 36);
    const button = box(1230, 8, 28, 26);
    const r = placePanel({ button, panel: PANEL, viewport: VIEW, avoid });
    expect(r.where).toBe("left");
    expect(r.left + PANEL.width).toBeLessThanOrEqual(avoid.left);
    expect(r.left).toBeGreaterThanOrEqual(8);
    expect(r.covers).toBe(false);
  });
  test("P7 a zero-size box (a layout that was not measured) is nothing to avoid", () => {
    const r = placePanel({ button: plusAt(120), panel: PANEL, viewport: VIEW, avoid: box(0, 0, 0, 0) });
    expect(r.where).toBe("below");
    expect(r.covers).toBe(false);
  });
  test("P8 the panel never leaves the screen at the left", () => {
    const r = placePanel({ button: box(100, 120, 28, 26), panel: PANEL, viewport: VIEW, avoid: null });
    expect(r.left).toBeGreaterThanOrEqual(8);
  });
});
