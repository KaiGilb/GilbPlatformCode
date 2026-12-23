/**
 * A row of share links. The links are plain anchors and work with no script. The copy-link button and the
 * share-sheet button are not in the page until `enhance.ts` adds them.
 */
import { useEffect, useRef } from "react";
import { enhanceShareButtons } from "./enhance";
import { defaultShareTargets, shareHref } from "./targets";
import type { ShareTarget } from "./types";
import "./share-buttons.css";

export interface ShareButtonsProps {
  /** The absolute address to share. */
  url: string;
  /** The page title, used as the share text. */
  title: string;
  /** A short word before the buttons. Left out when empty. */
  heading?: string;
  /** The start of each link's name: "<shareOn> <target label>". */
  shareOn?: string;
  copyLabel?: string;
  copiedText?: string;
  /** Said when the clipboard could not take the address. */
  copyFailedText?: string;
  /** The name of the read-only field that shows the address when copying failed. */
  copyFallbackLabel?: string;
  /** Added to the name of a link that opens a new tab. */
  newTabText?: string;
  targets?: ShareTarget[];
  /** How long "copied" stays, in milliseconds. */
  resetMs?: number;
  /** The share-sheet button's name; empty draws no such button. */
  shareSheetLabel?: string;
  /** The row at the start (default) or centred. */
  align?: "center" | "start";
  /** Only where React runs. */
  onCopy?: (ok: boolean) => void;
}

export function ShareButtons({
  url, title, heading = "Share", shareOn = "Share on", copyLabel = "Copy link", copiedText = "Link copied",
  copyFailedText = "Could not copy. Select the link below and copy it.", copyFallbackLabel = "Link to copy",
  newTabText = "(opens in a new tab)", targets = defaultShareTargets, resetMs = 2000,
  shareSheetLabel = "More ways to share", align = "start", onCopy,
}: ShareButtonsProps) {
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef(onCopy);
  latest.current = onCopy;
  useEffect(
    () => (root.current ? enhanceShareButtons(root.current, { onCopy: (ok) => latest.current?.(ok) }) : undefined),
    // The buttons are built again when their words or the address change.
    [url, title, copyLabel, shareSheetLabel],
  );

  return (
    <div
      ref={root}
      className={align === "center" ? "gw-share gw-share-center" : "gw-share"}
      data-enhance="share-buttons"
      data-url={url}
      data-title={title}
      data-copy-label={copyLabel}
      data-copied={copiedText}
      data-failed={copyFailedText}
      data-field-label={copyFallbackLabel}
      data-reset={resetMs}
      data-share-label={shareSheetLabel}
    >
      {heading ? <span className="gw-share-heading">{heading}</span> : null}

      {targets.map((t) => (
        <a
          key={t.id}
          className="gw-share-btn"
          href={shareHref(t.href, url, title)}
          target={t.newTab === false ? undefined : "_blank"}
          rel={t.newTab === false ? undefined : "noopener"}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d={t.icon} /></svg>
          <span className="gw-share-sr">{`${shareOn} ${t.label}${t.newTab === false ? "" : ` ${newTabText}`}`}</span>
        </a>
      ))}

      {/* The script's buttons go here. */}
      <span className="gw-share-own" />

      <span className="gw-share-status gw-share-sr" role="status" aria-live="polite" />
    </div>
  );
}
