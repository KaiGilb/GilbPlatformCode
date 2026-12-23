/**
 * A "Get the app" link to an app store. It draws nothing without an address, so a page without an app
 * never shows a dead button. No script: the link opens as any link does.
 */
import type { ReactNode } from "react";
import type { AppStoreClick } from "./types";
import "./app-store-button.css";

export interface AppStoreButtonProps {
  /** The store address. Empty or missing: nothing is drawn. */
  href?: string;
  /** The visible words. */
  label?: string;
  /** A longer name for screen readers. Left out, the visible words are the name. */
  ariaLabel?: string;
  /** `header` is compact, for a top bar; `inline` is a little larger, for a place in the text. */
  variant?: "header" | "inline";
  /** Where on the page the button is; sent with `onClick`. */
  location?: string;
  /** The mark before the words. Default the glyph below; `null` draws none; or the site's own. */
  icon?: ReactNode;
  /** Only where React runs. It never delays or stops the link. */
  onClick?: (detail: AppStoreClick) => void;
}

const GLYPH = (
  <svg className="gw-app-glyph" viewBox="0 0 384 512" width="18" height="18" aria-hidden="true" focusable="false">
    <path
      fill="currentColor"
      d="M318.7 268.7c-.2-36.7 16.4-64.4 50-84.8-18.8-26.9-47.2-41.7-84.7-44.6-35.5-2.8-74.3 20.7-88.5 20.7-15 0-49.4-19.7-76.4-19.7C63.3 141.2 4 184.8 4 273.5q0 39.3 14.4 81.2c12.8 36.7 59 126.7 107.2 125.2 25.2-.6 43-17.9 75.8-17.9 31.8 0 48.3 17.9 76.4 17.9 48.6-.7 90.4-82.5 102.6-119.3-65.2-30.7-61.7-90-61.7-91.9zM256.6 93c30.3-35.9 27.6-68.5 26.7-80.3-26.8 1.6-57.8 18.3-75.5 38.9-19.5 22.1-31 49.4-28.5 80.3 29 2.2 55.5-12.7 77.3-38.9z"
    />
  </svg>
);

export function AppStoreButton({
  href = "", label = "Get the app", ariaLabel = "", variant = "header", location = "header", icon = GLYPH, onClick,
}: AppStoreButtonProps) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener"
      className={`gw-app gw-app-${variant}`}
      aria-label={ariaLabel || undefined}
      onClick={onClick ? () => onClick({ href, label, location }) : undefined}
    >
      {icon}
      <span>{label}</span>
    </a>
  );
}
