/**
 * A heading and three to six short points that stay still on one side while large pictures or framed screens
 * scroll past on the other; the point that belongs to the picture in view lights up and shows its text.
 * The built page shows each point beside its picture (on a phone: under it), so without the script nothing is
 * missing. The script (`./enhance`) gathers the points into the still column.
 */
import { useEffect, useId, useRef, type ElementType, type ReactNode } from "react";
import { enhanceStickySplit } from "./enhance";
import "./split.css";

export type SplitFrame = "screen" | "phone" | "none";

export interface SplitPoint {
  title: string;
  body?: string;
  /** The picture's address. */
  image?: string;
  /** What the picture shows. Default `""`: the point's text says it. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture or block, drawn instead of `image`. */
  picture?: ReactNode;
  /** This picture's frame, over the part's `frame`. */
  frame?: SplitFrame;
}

export interface StickySplitProps {
  title: string;
  eyebrow?: string;
  intro?: string;
  /** Three to six points, each with its picture. */
  points: SplitPoint[];
  /** `screen`: a window around each picture. `phone`: a phone around it. `none`: the picture fills its stage. Default `screen`. */
  frame?: SplitFrame;
  /** The side the words stand on, on a wide screen. Default `start`. */
  side?: "start" | "end";
  /** `ink`: a near black band with light text. Default `page`: the site's own ground. */
  ground?: "page" | "ink";
  /** For a part that opens a page: the first picture loads at once, with high priority. */
  priority?: boolean;
  /** The heading's level. The points are one lower. Default 2. */
  headingLevel?: 1 | 2 | 3 | 4 | 5;
  /** The site's own action, under the points. */
  children?: ReactNode;
}

export function StickySplit({
  title,
  eyebrow,
  intro,
  points,
  frame = "screen",
  side = "start",
  ground = "page",
  priority = false,
  headingLevel = 2,
  children,
}: StickySplitProps) {
  const root = useRef<HTMLElement>(null);
  const id = `gw-split-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const Heading = `h${headingLevel}` as ElementType;
  const Sub = `h${headingLevel + 1}` as ElementType;
  useEffect(() => (root.current ? enhanceStickySplit(root.current) : undefined), [points.length]);

  const classes = ["gw-split", side === "end" && "gw-split-end", ground === "ink" && "gw-split-ink"].filter(Boolean).join(" ");

  return (
    <section ref={root} className={classes} data-enhance="sticky-split">
      <div className="gw-split-inner">
        <div className="gw-split-side">
          <div className="gw-split-head">
            {eyebrow ? <p className="gw-split-eyebrow">{eyebrow}</p> : null}
            <Heading className="gw-split-heading">{title}</Heading>
            {intro ? <p className="gw-split-intro">{intro}</p> : null}
          </div>
          {/* Shown only with the script on a wide screen; then the texts beside the pictures are taken away. */}
          <ol className="gw-split-index" role="list">
            {points.map((point, i) => (
              <li key={point.title} className="gw-split-point">
                <Sub className="gw-split-name">
                  <a className="gw-split-link" href={`#${id}-${i + 1}`}>
                    {point.title}
                  </a>
                </Sub>
                <span className="gw-split-bar" aria-hidden="true" />
                {point.body ? (
                  <div className="gw-split-more">
                    <div>
                      <p>{point.body}</p>
                    </div>
                  </div>
                ) : null}
              </li>
            ))}
          </ol>
          {children ? <div className="gw-split-action">{children}</div> : null}
        </div>
        <ol className="gw-split-items" role="list">
          {points.map((point, i) => {
            const kind = point.frame ?? frame;
            const first = priority && i === 0;
            return (
              <li key={point.title} id={`${id}-${i + 1}`} className="gw-split-item">
                <div className="gw-split-text">
                  <Sub className="gw-split-title">{point.title}</Sub>
                  {point.body ? <p className="gw-split-body">{point.body}</p> : null}
                </div>
                {point.picture || point.image ? (
                  <figure className={`gw-split-stage gw-split-${kind}`}>
                    <div className="gw-split-frame">
                      {kind === "screen" ? (
                        <div className="gw-split-chrome" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </div>
                      ) : null}
                      {point.picture ?? (
                        <img
                          src={point.image}
                          alt={point.imageAlt ?? ""}
                          width={point.imageWidth}
                          height={point.imageHeight}
                          loading={first ? "eager" : "lazy"}
                          fetchPriority={first ? "high" : undefined}
                          decoding="async"
                        />
                      )}
                    </div>
                  </figure>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
