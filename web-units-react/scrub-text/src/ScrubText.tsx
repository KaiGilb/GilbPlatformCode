/**
 * Lines of text that brighten one after another as the page scrolls. The brightening is CSS (each line has
 * its own view timeline), so a built page needs no script. Without support, on paper, with reduced motion or
 * in forced colours every line is at full strength.
 */
import type { CSSProperties } from "react";
import "./scrub.css";

export interface ScrubTextProps {
  /** The sentences, one per paragraph. */
  lines: string[];
  /** Opacity of a line not yet reached. Default 0.49: the lowest that keeps 3.2 to 1 for large text in the
   * sample themes. A lower value fails the contrast rule. */
  dim?: number;
  /** Opacity of a line reached. Default 1. */
  lit?: number;
  /** Where a line starts to brighten, as a part of the screen's height from the top. Default 0.85. */
  fadeStart?: number;
  /** Where a line is fully lit. Default 0.55; `fadeStart` must be larger. */
  fadeEnd?: number;
}

const vh = (fraction: number) => `${Math.round((1 - fraction) * 1000) / 10}vh`;

export function ScrubText({ lines, dim = 0.49, lit = 1, fadeStart = 0.85, fadeEnd = 0.55 }: ScrubTextProps) {
  const style = {
    "--gw-scrub-dim": dim,
    "--gw-scrub-lit": lit,
    "--gw-scrub-from": vh(fadeStart),
    "--gw-scrub-to": vh(fadeEnd),
  } as CSSProperties;
  return (
    <div className="gw-scrub" style={style}>
      {lines.map((line, i) => (
        <p key={i} className="gw-scrub-line">
          {line}
        </p>
      ))}
    </div>
  );
}
