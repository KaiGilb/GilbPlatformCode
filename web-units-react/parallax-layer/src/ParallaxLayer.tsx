/**
 * A plane that drifts a little against the scroll, for depth. The movement is CSS (a view timeline), so a
 * built page needs no script. Without support, on paper or with reduced motion the content stands in place.
 */
import type { CSSProperties, ElementType, ReactNode } from "react";
import "./parallax.css";

export interface ParallaxLayerProps {
  /** Parallax rate. Positive lags the scroll (reads deeper), negative leads it. Keep to 0.05 to 0.2. */
  rate?: number;
  /** Decorative planes are inert to input and hidden from assistive tech. Default true. */
  decorative?: boolean;
  /** The outer element. Default `div`. */
  tag?: string;
  /** Classes for the inner, moving element: layout that must move with it belongs here. */
  innerClass?: string;
  /** Classes for the outer element. */
  className?: string;
  children?: ReactNode;
}

export function ParallaxLayer({
  rate = 0.12,
  decorative = true,
  tag = "div",
  innerClass = "",
  className,
  children,
}: ParallaxLayerProps) {
  const Tag = tag as ElementType<Record<string, unknown>>;
  return (
    <Tag
      className={["gw-parallax", decorative && "gw-parallax-inert", className].filter(Boolean).join(" ")}
      aria-hidden={decorative ? "true" : undefined}
      // A decorative plane must not hold anything the keyboard can reach.
      inert={decorative || undefined}
    >
      <div
        className={["gw-parallax-inner", innerClass].filter(Boolean).join(" ")}
        style={{ "--gw-parallax-rate": rate } as CSSProperties}
      >
        {children}
      </div>
    </Tag>
  );
}
