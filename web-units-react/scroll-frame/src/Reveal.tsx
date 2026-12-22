/**
 * Content that fades and rises into place as it scrolls into view. A plain function with no state and no
 * effect; the movement is CSS (a scroll-driven animation), so a built page needs no script.
 */
import type { CSSProperties, ElementType, HTMLAttributes, ReactNode } from "react";
import "./reveal.css";

export interface RevealProps extends HTMLAttributes<HTMLElement> {
  /** The wrapper's element. Default `div`. */
  as?: ElementType;
  /** Steps (0 to 5) that the start waits: each step is a little more scrolling. Default 0. */
  delay?: number;
  /** How far the content rises, in px. Default 24. */
  distance?: number;
  /** Reveal each direct child on its own, each starting a step after the one before (at most 5 steps). */
  stagger?: boolean;
  children?: ReactNode;
}

export function Reveal({ as = "div", delay, distance, stagger, className, style, children, ...rest }: RevealProps) {
  const Tag = as as "div";
  const vars: Record<string, string | number> = {};
  if (delay !== undefined) vars["--gw-reveal-delay"] = Math.min(5, Math.max(0, delay));
  if (distance !== undefined) vars["--gw-reveal-distance"] = `${distance}px`;
  const classes = ["gw-reveal", stagger && "gw-reveal-stagger", className].filter(Boolean).join(" ");
  return (
    <Tag {...rest} className={classes} style={{ ...vars, ...style } as CSSProperties}>
      {children}
    </Tag>
  );
}
