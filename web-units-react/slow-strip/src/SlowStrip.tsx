/**
 * An edge-to-edge strip of near detail pictures, or of large words, that moves slowly and without a join.
 * The row is written twice; the copy is hidden from screen readers. Without the script it stands still and
 * scrolls sideways; the script (enhance.ts) moves it and adds the pause button.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { enhanceSlowStrip } from "./enhance";
import { groundOf, type Ground } from "./fit";
import "./slow-strip.css";

export interface StripItem {
  image?: string;
  /** Default "": say what the picture shows when it carries meaning. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. It is drawn twice. */
  picture?: ReactNode;
  /** CSS object-position of the picture. */
  focus?: string;
  /** A large word or two instead of a picture. */
  word?: string;
}

export interface SlowStripProps {
  /** Five to eight very near details, or words. */
  items: StripItem[];
  /** The accessible name of the strip. Default "Details". */
  label?: string;
  ground?: Ground;
  /** The colour of the words on the ground. */
  ink?: string;
  /** Pixels a second. Default 40; kept between 10 and 60. */
  speed?: number;
  /** The first pictures load at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  pauseLabel?: string;
  playLabel?: string;
}

export function SlowStrip({
  items,
  label = "Details",
  ground = "page",
  ink,
  speed = 40,
  priority = false,
  pauseLabel = "Pause the moving strip",
  playLabel = "Move the strip",
}: SlowStripProps) {
  const root = useRef<HTMLElement>(null);
  const colour = groundOf("gw-strip", ground, ink);
  const words = items.length > 0 && items.every((i) => i.word);
  useEffect(() => (root.current ? enhanceSlowStrip(root.current) : undefined), [items.length, speed]);

  const set = (copy: boolean) => (
    <ul className={copy ? "gw-strip-set gw-strip-copy" : "gw-strip-set"} role="list" aria-hidden={copy || undefined}>
      {items.map((item, i) => (
        <li key={i} className={item.word ? "gw-strip-item gw-strip-word" : "gw-strip-item gw-strip-shot"}>
          {item.word ?? item.picture ?? (item.image ? (
            <img
              src={item.image}
              alt={copy ? "" : (item.imageAlt ?? "")}
              width={item.imageWidth}
              height={item.imageHeight}
              loading={priority && !copy && i < 4 ? "eager" : "lazy"}
              fetchPriority={priority && !copy && i === 0 ? "high" : undefined}
              decoding="async"
              style={item.focus ? { objectPosition: item.focus } : undefined}
            />
          ) : null)}
        </li>
      ))}
    </ul>
  );

  return (
    <section
      ref={root}
      className={`gw-strip ${words ? "gw-strip-words" : "gw-strip-pictures"} ${colour.className}`}
      style={colour.style}
      aria-label={label}
      data-enhance="slow-strip"
      data-speed={Math.min(60, Math.max(10, speed))}
    >
      <div className="gw-strip-view" tabIndex={0} role="group" aria-label={label}>
        <div className="gw-strip-track">
          {set(false)}
          {set(true)}
        </div>
      </div>
      {/* The button does nothing without the script, so the script shows it. */}
      <button type="button" className="gw-strip-pause" aria-label={pauseLabel} data-pause={pauseLabel} data-play={playLabel} hidden />
    </section>
  );
}
