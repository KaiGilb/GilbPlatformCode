/**
 * A full-screen scene: a sky, two to four layers of land that move at slightly different speeds as the page
 * scrolls, a large two-tone headline and one action that sits on the horizon. `variant="closing"` is the same
 * world at night, to end a page. The movement is CSS (a view timeline), so a built page needs no script.
 */
import { useId, type CSSProperties, type ElementType, type ReactNode } from "react";
import { HILLS, STARS } from "./hills";
import "./horizon.css";

/** One cut-out picture of land (or anything): transparent above its outline, anchored at the bottom. */
export interface HorizonLayer {
  /** The picture's address. */
  image?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture element, drawn instead of `image`. */
  picture?: ReactNode;
  /** The layer's least height as a share of the screen's height, 0.08 to 0.7. A wider screen shows it taller, at the picture's own shape. */
  height?: number;
}

export interface HorizonCoverProps {
  /** The headline's first part, in the full text colour. */
  title: string;
  /** The headline's second part, on its own line, quieter. */
  titleSecond?: string;
  eyebrow?: string;
  subtitle?: string;
  /** A button on the horizon; no label, no button. Not drawn when `children` is given. */
  ctaLabel?: string;
  /** The button's route. Default `/contact/`. */
  ctaTo?: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** The site's own action, for example a short form. It sits on a panel on the horizon. */
  children?: ReactNode;
  /** Draw `children` straight on the sky, without the panel. */
  bare?: boolean;
  /** Your own land, back to front, two to four. Without it the part draws calm hills in the site's colours. */
  layers?: HorizonLayer[];
  /** The sky. Default `dusk`. The closing scene is always night. */
  time?: "dawn" | "day" | "dusk";
  /** `cover` opens a page; `closing` ends it. Default `cover`. */
  variant?: "cover" | "closing";
  /** Default 1 for the cover, 2 for the closing scene. */
  headingLevel?: 1 | 2 | 3;
  /** Default `center`. */
  align?: "center" | "start";
}

/** How far each layer falls behind the page, back to front; the front one stands still. */
const rate = (index: number, count: number) => Math.round((0.24 * (count - 1 - index) * 1000) / (count - 1 || 1)) / 1000;
/** Heights for picture layers that give none: the back one is the tallest. */
const HEIGHTS: Record<number, number[]> = { 1: [0.36], 2: [0.42, 0.22], 3: [0.44, 0.32, 0.2], 4: [0.46, 0.36, 0.27, 0.18] };
const clampHeight = (h: number) => Math.min(0.7, Math.max(0.08, h));

export function HorizonCover({
  title,
  titleSecond,
  eyebrow,
  subtitle,
  ctaLabel,
  ctaTo = "/contact/",
  linkComponent = "a",
  children,
  bare = false,
  layers,
  time = "dusk",
  variant = "cover",
  headingLevel,
  align = "center",
}: HorizonCoverProps) {
  const id = `gw-horizon-${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
  const closing = variant === "closing";
  const Title = `h${headingLevel ?? (closing ? 2 : 1)}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const own = (layers ?? []).filter((l) => l.image || l.picture).slice(0, 4);
  const classes = [
    "gw-horizon",
    closing ? "gw-horizon-closing gw-horizon-night" : `gw-horizon-${time}`,
    own.length > 0 && "gw-horizon-pictures",
    align === "start" && "gw-horizon-align-start",
  ].filter(Boolean).join(" ");
  const layerStyle = (i: number, count: number, height: number) =>
    ({ "--gw-horizon-rate": rate(i, count), "--gw-horizon-h": height }) as CSSProperties;

  const action = children ? (
    <div className={bare ? "gw-horizon-action" : "gw-horizon-action gw-horizon-panel"}>{children}</div>
  ) : ctaLabel ? (
    <div className="gw-horizon-action">
      <Link {...(linkComponent === "a" ? { href: ctaTo } : { to: ctaTo })} className="gw-horizon-cta">
        {ctaLabel}
      </Link>
    </div>
  ) : null;

  return (
    <section className={classes}>
      <div className="gw-horizon-sky" aria-hidden="true">
        {closing ? (
          <svg className="gw-horizon-stars" viewBox="0 0 1440 700" preserveAspectRatio="xMidYMin slice" focusable="false">
            {STARS.map(([x, y, r, o]) => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r={r} opacity={o} />
            ))}
          </svg>
        ) : null}
        <div className="gw-horizon-glow" />
      </div>
      <div className="gw-horizon-land" aria-hidden="true">
        {own.length
          ? own.map((layer, i) => (
              <div key={i} className="gw-horizon-layer" style={layerStyle(i, own.length, clampHeight(layer.height ?? HEIGHTS[own.length]![i]!))}>
                {layer.picture ?? (
                  <img
                    src={layer.image}
                    alt=""
                    width={layer.imageWidth}
                    height={layer.imageHeight}
                    loading={closing ? "lazy" : "eager"}
                    // The back layer is the tallest picture of the first screen.
                    fetchPriority={closing ? "low" : i === 0 ? "high" : "auto"}
                    decoding="async"
                  />
                )}
              </div>
            ))
          : HILLS.map((hill, i) => (
              <div key={i} className={`gw-horizon-layer gw-horizon-hill gw-horizon-hill-${i + 1}`} style={layerStyle(i, HILLS.length, hill.height)}>
                <svg viewBox="0 0 1440 400" preserveAspectRatio="none" focusable="false">
                  <linearGradient id={`${id}-${i}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0.1" className="gw-horizon-stop-top" />
                    <stop offset="0.9" className="gw-horizon-stop-foot" />
                  </linearGradient>
                  <path d={`${hill.ridge} L1440 400 L0 400 Z`} fill={`url(#${id}-${i})`} />
                  <path d={hill.ridge} className="gw-horizon-rim" vectorEffect="non-scaling-stroke" />
                </svg>
              </div>
            ))}
      </div>
      {own.length ? <div className="gw-horizon-shade" aria-hidden="true" /> : null}
      <div className="gw-horizon-inner">
        <div className="gw-horizon-copy">
          {eyebrow ? <p className="gw-horizon-eyebrow">{eyebrow}</p> : null}
          <Title className="gw-horizon-title">
            <span className="gw-horizon-first">{title}</span>
            {titleSecond ? (
              <>
                {" "}
                <span className="gw-horizon-second">{titleSecond}</span>
              </>
            ) : null}
          </Title>
          {subtitle ? <p className="gw-horizon-subtitle">{subtitle}</p> : null}
        </div>
        {action}
      </div>
    </section>
  );
}
