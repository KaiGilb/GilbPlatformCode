/** A box on the screen, in the page's pixels (what `getBoundingClientRect` gives). */
export interface Box {
  top: number;
  left: number;
  right: number;
  bottom: number;
}

export interface PanelPlace {
  top: number;
  left: number;
  where: "below" | "above" | "right" | "left";
  /** True when no place was found that keeps `avoid` free: the panel stays below the button and covers it. */
  covers: boolean;
}

const GAP = 4;
const EDGE = 8;

const meets = (a: Box, b: Box) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;

/**
 * Where the open "+" panel goes. Below the button (as before) unless that would cover `avoid` (the blank row of a short table): then
 * above the button, then to the right of, then to the left of the area that must stay free, the first that fits the screen and leaves
 * it free. When none does, below the button again, `covers: true`. A box with no size (a layout nobody measured) is nothing to avoid.
 */
export function placePanel(input: {
  button: Box;
  panel: { width: number; height: number };
  viewport: { width: number; height: number };
  avoid: Box | null;
}): PanelPlace {
  const { button, panel, viewport } = input;
  const avoid = input.avoid && input.avoid.right > input.avoid.left && input.avoid.bottom > input.avoid.top ? input.avoid : null;
  const clampLeft = (l: number) => Math.max(EDGE, Math.min(l, viewport.width - panel.width - EDGE));
  const clampTop = (t: number) => Math.max(EDGE, Math.min(t, viewport.height - panel.height - EDGE));
  const boxAt = (top: number, left: number): Box => ({ top, left, right: left + panel.width, bottom: top + panel.height });
  const belowLeft = clampLeft(button.right - panel.width);
  const below: PanelPlace = { top: button.bottom + GAP, left: belowLeft, where: "below", covers: false };
  if (!avoid || !meets(boxAt(below.top, below.left), avoid)) return below;

  const aboveTop = button.top - GAP - panel.height;
  if (aboveTop >= EDGE && !meets(boxAt(aboveTop, belowLeft), avoid)) return { top: aboveTop, left: belowLeft, where: "above", covers: false };

  const sideTop = clampTop(button.top);
  const rightLeft = Math.max(button.right, avoid.right) + EDGE;
  if (rightLeft + panel.width <= viewport.width - EDGE && !meets(boxAt(sideTop, rightLeft), avoid)) return { top: sideTop, left: rightLeft, where: "right", covers: false };
  const leftLeft = Math.min(button.left, avoid.left) - EDGE - panel.width;
  if (leftLeft >= EDGE && !meets(boxAt(sideTop, leftLeft), avoid)) return { top: sideTop, left: leftLeft, where: "left", covers: false };

  return { ...below, covers: true };
}
