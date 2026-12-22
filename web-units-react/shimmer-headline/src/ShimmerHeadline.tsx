/**
 * A headline that one highlight band sweeps across once, when it is first seen. The page is drawn with a
 * plain heading; the small script in `./enhance` starts the pass, and where React runs the component calls it.
 */
import { useEffect, useRef, type ElementType, type HTMLAttributes, type ReactNode } from "react";
import { enhanceShimmerHeadline } from "./enhance";
import "./shimmer.css";

export interface ShimmerHeadlineProps extends HTMLAttributes<HTMLElement> {
  /** The heading element. Default `h` with `headingLevel`. */
  tag?: string;
  /** The level when `tag` is not given. Default 2. */
  headingLevel?: 1 | 2 | 3 | 4 | 5 | 6;
  /** On a dark section: the band sweeps over the page colour instead of the text colour. */
  onDark?: boolean;
  children?: ReactNode;
}

export function ShimmerHeadline({ tag, headingLevel = 2, onDark = false, className, children, ...rest }: ShimmerHeadlineProps) {
  const Tag = (tag ?? `h${headingLevel}`) as "h2";
  const el = useRef<HTMLHeadingElement>(null);
  useEffect(() => (el.current ? enhanceShimmerHeadline(el.current) : undefined), [Tag]);
  return (
    <Tag
      {...rest}
      ref={el}
      data-enhance="shimmer-headline"
      className={["gw-shimmer", onDark && "gw-shimmer-dark", className].filter(Boolean).join(" ")}
    >
      {children}
    </Tag>
  );
}
