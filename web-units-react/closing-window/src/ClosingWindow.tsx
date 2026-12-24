/**
 * A full-screen picture with a few words that closes to a smaller frame while scrolling, and the next caption
 * appears on the free sides. CSS only (a view timeline and clip-path; the picture is never scaled). Without
 * it, with reduced motion and on paper, the small picture stands with its caption.
 */
import { useId, type CSSProperties, type ElementType, type ReactNode } from "react";
import { groundOf, lineSpans, linesOf, type Ground } from "./fit";
import "./closing-window.css";

export interface ClosingWindowProps {
  /** Five to ten words over the picture. Each string is one line. */
  title: string | string[];
  /** Other lines for a narrow screen. */
  phoneLines?: string[];
  image?: string;
  /** Default "": say what the picture shows when it carries meaning. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** CSS object-position of the picture. The subject belongs in the middle third. */
  focus?: string;
  /** The next caption: a few words on one side of the small picture. Each string is one line. */
  caption?: string | string[];
  /** A short text on the other side. */
  text?: string;
  /** A link under the text; drawn only with both. */
  linkLabel?: string;
  linkTo?: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  ground?: Ground;
  /** The colour of the caption on the ground. */
  ink?: string;
  /** Default 2. The caption is one level lower. */
  headingLevel?: 1 | 2 | 3;
  /** The picture loads at once. Set it when this is the first scene on the page. */
  priority?: boolean;
}

export function ClosingWindow({
  title,
  phoneLines,
  image,
  imageAlt = "",
  imageWidth,
  imageHeight,
  picture,
  focus,
  caption,
  text,
  linkLabel,
  linkTo,
  linkComponent = "a",
  ground = "page",
  ink,
  headingLevel = 2,
  priority = false,
}: ClosingWindowProps) {
  const id = `gw-window-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const Title = `h${headingLevel}` as ElementType;
  const Caption = `h${headingLevel + 1}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const colour = groundOf("gw-window", ground, ink);
  const link = linkLabel && linkTo;

  return (
    <section className={`gw-window ${colour.className}`} style={colour.style} aria-labelledby={id}>
      <div className="gw-window-screen">
        <Title className="gw-window-title" id={id}>
          {lineSpans("gw-window", linesOf(title), phoneLines)}
        </Title>
        <div className="gw-window-picture" style={focus ? ({ "--gw-window-focus": focus } as CSSProperties) : undefined}>
          {picture ?? (image ? (
            <img
              src={image}
              alt={imageAlt}
              width={imageWidth}
              height={imageHeight}
              loading={priority ? "eager" : "lazy"}
              fetchPriority={priority ? "high" : undefined}
              decoding="async"
            />
          ) : null)}
        </div>
        {caption || text || link ? (
          <div className="gw-window-notes">
            {caption ? (
              <Caption className="gw-window-caption">{lineSpans("gw-window", linesOf(caption), undefined)}</Caption>
            ) : null}
            {text || link ? (
              <div className="gw-window-aside">
                {text ? <p className="gw-window-text">{text}</p> : null}
                {link ? (
                  <Link {...(linkComponent === "a" ? { href: linkTo } : { to: linkTo })} className="gw-window-link">
                    {linkLabel}
                  </Link>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
