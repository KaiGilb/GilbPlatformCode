/**
 * One large picture with 3 to 6 named points. In the built HTML each point is a link to its text in a list
 * beside the picture. The script (enhance.ts) swaps the links for buttons and shows one text at a time.
 */
import { useEffect, useId, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";
import { enhanceLabelledPicture } from "./enhance";
import "./labelled-picture.css";

export interface PicturePoint {
  name: string;
  text: string;
  /** Where the point sits, in percent of the picture's width and height. */
  x: number;
  y: number;
}

export interface LabelledPictureProps {
  /** 3 to 6 points. Keep them at least a sixth of the picture's width apart. */
  points: PicturePoint[];
  image?: string;
  /** Say what the picture shows. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. It must fill the width at its own height. */
  picture?: ReactNode;
  heading?: string;
  intro?: string;
  /** The heading's level; point names are one below it. Default 2. */
  headingLevel?: 2 | 3 | 4;
  /** `cutout` (default): the picture stands free. `framed`: rounded corners and a frame. */
  look?: "cutout" | "framed";
  /** The picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  align?: "center" | "start";
  previousLabel?: string;
  nextLabel?: string;
}

const percent = (v: number) => `${Math.min(100, Math.max(0, v))}%`;

export function LabelledPicture({
  points,
  image,
  imageAlt = "",
  imageWidth,
  imageHeight,
  picture,
  heading,
  intro,
  headingLevel = 2,
  look = "cutout",
  priority = false,
  align = "start",
  previousLabel = "Previous point",
  nextLabel = "Next point",
}: LabelledPictureProps) {
  const id = `gw-points-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const Heading = `h${headingLevel}` as ElementType;
  const Name = `h${headingLevel + (heading ? 1 : 0)}` as ElementType;
  const root = useRef<HTMLElement>(null);
  const shown = points.slice(0, 6);
  useEffect(() => (root.current ? enhanceLabelledPicture(root.current) : undefined), [shown.length]);
  const spot = (p: PicturePoint) => ({ "--gw-points-x": percent(p.x), "--gw-points-y": percent(p.y) }) as CSSProperties;
  const side = (p: PicturePoint) => ((p.x < 50 && p.x > 22) || p.x >= 78 ? " gw-points-before" : "");

  return (
    <section
      ref={root}
      className={`gw-points${look === "framed" ? " gw-points-framed" : ""}${align === "center" ? " gw-points-center" : ""}`}
      aria-labelledby={heading ? id : undefined}
      data-enhance="labelled-picture"
    >
      <div className="gw-points-frame">
        <div className="gw-points-layout">
          {heading || intro ? (
            <div className="gw-points-head">
              {heading ? (
                <Heading className="gw-points-heading" id={id}>
                  {heading}
                </Heading>
              ) : null}
              {intro ? <p className="gw-points-intro">{intro}</p> : null}
            </div>
          ) : null}
          <div className="gw-points-stage">
            {picture ?? (
              <img
                className="gw-points-image"
                src={image}
                alt={imageAlt}
                width={imageWidth}
                height={imageHeight}
                loading={priority ? "eager" : "lazy"}
                fetchPriority={priority ? "high" : undefined}
                decoding="async"
              />
            )}
            {shown.map((p, i) => (
              <span key={i} className={`gw-points-spot${side(p)}`} style={spot(p)}>
                <a className="gw-points-point" href={`#${id}-${i + 1}`}>
                  <span className="gw-points-mark" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="gw-points-tag">{p.name}</span>
                </a>
                <button type="button" className="gw-points-point" aria-controls={`${id}-${i + 1}`} hidden>
                  <span className="gw-points-mark" aria-hidden="true">
                    {i + 1}
                  </span>
                  <span className="gw-points-tag">{p.name}</span>
                </button>
              </span>
            ))}
          </div>
          <div className="gw-points-panel">
            <ol className="gw-points-list" aria-live="polite">
              {shown.map((p, i) => (
                <li key={i} id={`${id}-${i + 1}`} className="gw-points-item">
                  <span className="gw-points-number" aria-hidden="true">
                    {i + 1}
                  </span>
                  <Name className="gw-points-name">{p.name}</Name>
                  <p className="gw-points-text">{p.text}</p>
                </li>
              ))}
            </ol>
            <div className="gw-points-steps" hidden>
              <button type="button" className="gw-points-step" data-step="-1" aria-label={previousLabel} />
              <span className="gw-points-count" aria-hidden="true" />
              <button type="button" className="gw-points-step" data-step="1" aria-label={nextLabel} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
