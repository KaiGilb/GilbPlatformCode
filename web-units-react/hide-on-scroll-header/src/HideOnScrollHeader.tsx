/**
 * A sticky site header: it slides away while the visitor scrolls down but keeps its call to action, and comes back
 * on any scroll up. CSS does the sticking; the plain script in `./enhance` follows the direction of scroll, and
 * this component calls it in one effect. No React state.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { enhanceHideOnScrollHeader } from "./enhance";
import type { HeaderConfig } from "./headerState";
import "./hide-on-scroll-header.css";

export interface HideOnScrollHeaderProps {
  logo?: ReactNode;
  /** Links or a section menu; give it your own `<nav aria-label>`. */
  nav?: ReactNode;
  /** The call to action. It never hides. Default: a link from `ctaHref` and `ctaLabel`. */
  cta?: ReactNode;
  /** The id the skip link jumps to, with its #. */
  skipTarget?: string;
  skipLabel?: string;
  ctaHref?: string;
  ctaLabel?: string;
  /** Overrides of the scroll thresholds (hideAfterPx, deadZonePx, topPx, settleMs, inputWindowMs). */
  thresholds?: Partial<HeaderConfig>;
  /** The bar takes no space and lies clear over the page's first section, which the host pads for it. */
  overlay?: boolean;
}

export function HideOnScrollHeader({
  logo,
  nav,
  cta,
  skipTarget = "#main",
  skipLabel = "Skip to content",
  ctaHref = "#meeting",
  ctaLabel = "",
  thresholds,
  overlay,
}: HideOnScrollHeaderProps) {
  const root = useRef<HTMLDivElement>(null);
  const data = thresholds ? JSON.stringify(thresholds) : undefined;
  useEffect(() => enhanceHideOnScrollHeader(root.current!), [data, overlay]);

  return (
    <div ref={root} className="gw-header-root" data-enhance="hide-on-scroll-header" data-overlay={overlay ? "" : undefined} data-thresholds={data}>
      <a href={skipTarget} className="gw-header-skip">{skipLabel}</a>
      {/* While this strip at the page's top is on screen we are "at the top". */}
      <div className="gw-header-sentinel" aria-hidden="true" />
      <header className="gw-header">
        <div className="gw-header-inner">
          <div className="gw-header-fade gw-header-logo">{logo}</div>
          <div className="gw-header-right">
            <div className="gw-header-fade gw-header-nav">{nav}</div>
            <div className="gw-header-cta">{cta ?? (ctaLabel ? <a href={ctaHref} className="gw-header-cta-link">{ctaLabel}</a> : null)}</div>
          </div>
        </div>
      </header>
    </div>
  );
}
