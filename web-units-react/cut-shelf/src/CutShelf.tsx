/**
 * A shelf: a row of tall cards that scrolls sideways, always cut by the screen edge. With pictures, or as a
 * menu of text cards in colour. The row is a native scroller with snap, so it works with no script; the
 * script (enhance.ts) adds the previous and next buttons. Nothing moves by itself.
 */
import { useEffect, useId, useRef, type CSSProperties, type ElementType, type ReactNode } from "react";
import { enhanceCutShelf } from "./enhance";
import { groundOf, letters, lineSpans, linesOf, type Ground } from "./fit";
import "./cut-shelf.css";

export interface ShelfItem {
  /** The thing's name. */
  title: string;
  /** One line about it. */
  text?: string;
  /** A price or a date. */
  meta?: string;
  image?: string;
  /** Default "" (decoration): the name is beside the picture. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** CSS object-position of the picture. */
  focus?: string;
  /** The name becomes a link to this address, and the whole card can be pressed. */
  to?: string;
  /** A text card's own field colour, and the colour of its words. Give both. */
  color?: string;
  ink?: string;
}

export interface CutShelfProps {
  /** Two to four words. Several strings are several lines. */
  title: string | string[];
  /** Other lines for a narrow screen. */
  phoneLines?: string[];
  items: ShelfItem[];
  ground?: Ground;
  /** The colour of the words on the ground. */
  ink?: string;
  /** Default 2. The names of the things are one level lower. */
  headingLevel?: 1 | 2 | 3;
  /** The first cards' pictures load at once. Set it when this is the first scene on the page. */
  priority?: boolean;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  previousLabel?: string;
  nextLabel?: string;
}

export function CutShelf({
  title,
  phoneLines,
  items,
  ground = "page",
  ink,
  headingLevel = 2,
  priority = false,
  linkComponent = "a",
  previousLabel = "Previous",
  nextLabel = "Next",
}: CutShelfProps) {
  const id = `gw-shelf-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const root = useRef<HTMLElement>(null);
  const Title = `h${headingLevel}` as ElementType;
  const Name = `h${headingLevel + 1}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const colour = groundOf("gw-shelf", ground, ink);
  useEffect(() => (root.current ? enhanceCutShelf(root.current) : undefined), [items.length]);

  return (
    <section ref={root} className={`gw-shelf ${colour.className}`} style={colour.style} aria-labelledby={id} data-enhance="cut-shelf">
      <div className="gw-shelf-head">
        <Title className="gw-shelf-title" id={id}>
          {lineSpans("gw-shelf", linesOf(title), phoneLines)}
        </Title>
        {/* The buttons do nothing without the script, so the script shows them. */}
        <div className="gw-shelf-nav" hidden>
          <button type="button" data-step="-1" aria-label={previousLabel} />
          <button type="button" data-step="1" aria-label={nextLabel} />
        </div>
      </div>
      <div className="gw-shelf-track" tabIndex={0} role="group" aria-labelledby={id}>
        <ul className="gw-shelf-row" role="list">
          {items.map((item, i) => {
            const shown = item.picture ?? (item.image ? (
              <img
                src={item.image}
                alt={item.imageAlt ?? ""}
                width={item.imageWidth}
                height={item.imageHeight}
                loading={priority && i < 4 ? "eager" : "lazy"}
                fetchPriority={priority && i === 0 ? "high" : undefined}
                decoding="async"
                style={item.focus ? { objectPosition: item.focus } : undefined}
              />
            ) : null);
            const style = {
              "--gw-shelf-word": letters(item.title.split(/\s+/)),
              "--gw-shelf-price": letters([item.meta ?? ""]),
              ...(item.color ? { "--gw-shelf-field": item.color } : null),
              ...(item.ink ? { "--gw-shelf-field-ink": item.ink } : null),
            } as CSSProperties;
            return (
              <li key={i} className={shown ? "gw-shelf-card gw-shelf-pictured" : "gw-shelf-card gw-shelf-plain"} style={style}>
                {shown ? <div className="gw-shelf-media">{shown}</div> : null}
                <div className="gw-shelf-words">
                  <Name className="gw-shelf-name">
                    {item.to ? (
                      <Link {...(linkComponent === "a" ? { href: item.to } : { to: item.to })} className="gw-shelf-link">
                        {item.title}
                      </Link>
                    ) : (
                      item.title
                    )}
                  </Name>
                  {item.text ? <p className="gw-shelf-text">{item.text}</p> : null}
                  {item.meta ? <p className="gw-shelf-meta">{item.meta}</p> : null}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
