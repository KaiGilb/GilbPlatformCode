/**
 * The last screen of a page: contact facts and one action, and the business name as live text along the whole
 * width of the foot. Or, as `picture`, one full picture with small type. A plain function, no script: CSS sizes
 * the name from a count of its letters, and SVG text fills the width exactly in any typeface.
 */
import type { CSSProperties, ElementType, ReactNode } from "react";
import { halve, room, width } from "./fit";
import "./ending.css";

/** One line of a fact: plain words, or words with an address (`tel:`, `mailto:`, a page). */
export type EndingLine = string | { text: string; href: string };

export interface EndingFact {
  /** A short word over the lines, for example "Open". */
  label?: string;
  lines: EndingLine[];
}

export interface NameEndingProps {
  /** The business name. */
  name: string;
  /** How the name breaks on a narrow screen (it is one line on a wide one). Default: a name of more than eight
   * letters and several words breaks in two. */
  nameLines?: string[];
  /** `name`: the name along the whole width. `picture`: a full picture and small type. Default `name`. */
  form?: "name" | "picture";
  /** Two or three columns of contact facts. */
  facts?: EndingFact[];
  /** A short line over the action. */
  title?: string;
  ctaLabel?: string;
  /** Default `/contact/`. */
  ctaTo?: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** The site's own action, instead of the button. */
  children?: ReactNode;
  /** The site's footer links, drawn quietly above the name. */
  footer?: ReactNode;
  /** The element: `footer` when this ending is the page's footer. Default `section`. */
  as?: "section" | "footer";
  /** `picture` form: the picture's address, and its text alternative (default `""`, decoration). */
  image?: string;
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture element, instead of `image`. */
  picture?: ReactNode;
  focus?: string;
  /** `page`, `ink`, `accent` or any CSS colour. Default `accent` (`picture` form: a near black under the picture). */
  ground?: "page" | "ink" | "accent" | (string & {});
  /** The text colour. */
  ink?: string;
  headingLevel?: 1 | 2 | 3;
}

export function NameEnding({
  name,
  nameLines,
  form = "name",
  facts = [],
  title,
  ctaLabel,
  ctaTo = "/contact/",
  linkComponent = "a",
  children,
  footer,
  as = "section",
  image,
  imageAlt = "",
  imageWidth,
  imageHeight,
  picture,
  focus,
  ground,
  ink,
  headingLevel = 2,
}: NameEndingProps) {
  const Root = as as ElementType;
  const Title = `h${headingLevel}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const big = form === "name";
  const given = (nameLines ?? []).map((l) => l.trim()).filter(Boolean);
  const parts = given.length ? given : halve(name);
  const sizes = parts.map(width);
  const total = width(parts.join(" "));
  const space = room(parts);
  const field = ground ?? (big ? "accent" : undefined);
  const named = field === "page" || field === "ink" || field === "accent" ? field : undefined;
  const style = {
    "--gw-total": Math.max(4, total),
    "--gw-longest": Math.max(4, ...sizes),
    "--gw-up": space.up,
    "--gw-down": space.down,
    ...(field && !named ? { "--gw-ending-ground": field } : null),
    ...(ink ? { "--gw-ending-ink": ink } : null),
    ...(focus ? { "--gw-focus": focus } : null),
  } as CSSProperties;
  const classes = [
    "gw-ending",
    `gw-ending-form-${form}`,
    named && `gw-ending-ground-${named}`,
    parts.length > 1 && "gw-ending-broken",
  ].filter(Boolean).join(" ");

  const action = children ?? (ctaLabel ? (
    <Link {...(linkComponent === "a" ? { href: ctaTo } : { to: ctaTo })} className="gw-ending-cta">
      {ctaLabel}
    </Link>
  ) : null);
  const list = facts.slice(0, 3);
  const contact = list.length || title || action ? (
    <div className="gw-ending-contact" style={{ "--gw-cols": Math.max(1, list.length) } as CSSProperties}>
      {title || action ? (
        <div className="gw-ending-act">
          {title ? <Title className="gw-ending-title">{title}</Title> : null}
          {action}
        </div>
      ) : null}
      {list.length ? (
        <div className="gw-ending-facts">
          {list.map((fact, i) => (
            <div key={i} className="gw-ending-fact">
              {fact.label ? <p className="gw-ending-label">{fact.label}</p> : null}
              <ul>
                {fact.lines.map((line, k) => (
                  <li key={k}>
                    {typeof line === "string" ? line : <a href={line.href}>{line.text}</a>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  ) : null;

  // A narrow screen gives each part its own line; a wide one sets them side by side.
  const nameText = parts.length ? (
    big ? (
      <p className="gw-ending-name">
        {parts.map((part, i) => (
          <svg key={i} className="gw-ending-line" role="none" focusable="false" style={{ "--gw-part": Math.max(1, sizes[i]!) } as CSSProperties}>
            <text x="0" y={`${space.up}em`} {...(total >= 3 ? { textLength: "100%", lengthAdjust: "spacingAndGlyphs" } : null)}>
              {part}
            </text>
            {i < parts.length - 1 ? <text className="gw-ending-space"> </text> : null}
          </svg>
        ))}
      </p>
    ) : (
      <p className="gw-ending-name">{name}</p>
    )
  ) : null;

  const hasPicture = !big && Boolean(picture || image);
  return (
    <Root className={classes} style={style}>
      {hasPicture ? (
        <div className="gw-ending-media">
          {picture ?? (
            <img src={image} alt={imageAlt} width={imageWidth} height={imageHeight} loading="lazy" decoding="async" />
          )}
        </div>
      ) : null}
      <div className="gw-ending-inner">
        {big ? null : nameText}
        {contact}
        {footer ? <div className="gw-ending-footer">{footer}</div> : null}
        {big ? <div className="gw-ending-foot">{nameText}</div> : null}
      </div>
    </Root>
  );
}
