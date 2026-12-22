/**
 * Fixed film grain over the whole page: one inert element, hidden from screen readers. Static paint, so a
 * built page needs no script. The site sets zIndex so the grain sits above content and below its menus.
 */
import type { GrainOverlayProps } from "./types";
import "./grain-overlay.css";

// Encoded once: a 180px fractal-noise tile.
const GRAIN_URI =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='g'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='180' height='180' filter='url(%23g)'/%3E%3C/svg%3E\")"

export function GrainOverlay({ zIndex = 30 }: GrainOverlayProps) {
  return <div className="gw-grain" aria-hidden="true" style={{ zIndex, backgroundImage: GRAIN_URI }} />;
}
