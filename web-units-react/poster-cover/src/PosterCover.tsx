/**
 * A first screen as a poster. `split`: large lines over a full-screen picture. `behind`: a huge word on a flat
 * field with a cut-out object in front of it. `low`: a full-screen picture and one line low in a corner.
 * `claim`: the claim alone, very large, with one near picture touching the right screen edge.
 * A plain function: the type is sized by CSS from a letter count, the movement is CSS, so no script.
 */
import type { CSSProperties, ElementType, ReactNode } from "react";
import { halve, longest } from "./fit";
import "./poster.css";

/** Where the cut-out object of the `behind` look stands. */
export interface PosterStand {
  /** The object's middle, in % of the width from the left. Default 62. */
  x?: number;
  /** Its height, in % of the screen's height (25 to 80). Default 56. */
  height?: number;
  /** How far it reaches up into the last line, as a share of that line (0 to 0.8). Default 0.25. */
  overlap?: number;
}

export interface PosterCoverProps {
  look?: "split" | "behind" | "low" | "claim";
  /** The headline, one string per line. A word is never split. Drawn as the page's one heading. */
  lines: string[];
  /** Other lines for a narrow screen, for the same words. Without them, one or two long lines of several words
   * are each broken in two there (never in `low`, whose line wraps). */
  phoneLines?: string[];
  /** At most 15 words of small text. */
  text?: string;
  /** The one action; no label, no action. */
  ctaLabel?: string;
  /** The action's route. Default `/contact/`. */
  ctaTo?: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** The site's own action, drawn instead of the button. */
  children?: ReactNode;
  /** The picture's address; in `behind` it is the cut-out object, transparent around its outline. */
  image?: string;
  /** A tall crop for a narrow screen. */
  phoneImage?: string;
  /** The picture's text alternative. Default `""`: the picture is decoration. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture element, drawn instead of `image`. */
  picture?: ReactNode;
  /** The part of the picture that must stay in view, as `object-position`. Default `50% 50%`. */
  focus?: string;
  phoneFocus?: string;
  /** Load the picture at once. Default true: this is the first screen. */
  priority?: boolean;
  /** `split` only. `step`: every second line is pushed to the right. `corners`: the lines go to opposite corners. */
  arrange?: "step" | "corners";
  /** `low` only: the corner the line stands in. Default `left`. */
  corner?: "left" | "right";
  /** `behind` only. */
  stand?: PosterStand;
  /** `behind` only: where the word stands across the screen. Default `center`. */
  align?: "center" | "start";
  /** The field's colour: `page`, `ink`, `accent` or any CSS colour. Default: `accent` for `behind`, `page` for
   * `claim`, a near black under the pictures of `split` and `low`. */
  ground?: "page" | "ink" | "accent" | (string & {});
  /** The text colour. */
  ink?: string;
  /** Room kept free at the top for the site's header, which lies over the cover. A CSS length. Default `4.5rem`. */
  headerSpace?: string;
  /** The shade over a picture that carries words. Default true; `"light"` or false for a dark picture. */
  shade?: boolean | "light";
  headingLevel?: 1 | 2 | 3;
}

const within = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

export function PosterCover({
  look = "split",
  lines,
  phoneLines,
  text,
  ctaLabel,
  ctaTo = "/contact/",
  linkComponent = "a",
  children,
  image,
  phoneImage,
  imageAlt = "",
  imageWidth,
  imageHeight,
  picture,
  focus,
  phoneFocus,
  priority = true,
  arrange = "step",
  corner = "left",
  stand,
  align = "center",
  ground,
  ink,
  headerSpace,
  shade = true,
  headingLevel = 1,
}: PosterCoverProps) {
  const Title = `h${headingLevel}` as ElementType;
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const wide = lines.map((l) => l.trim()).filter(Boolean);
  const given = (phoneLines ?? []).map((l) => l.trim()).filter(Boolean);
  const own = given.length ? given : look !== "low" && wide.length <= 2 ? wide.flatMap((l) => halve(l)) : [];
  const phone = own.length && own.join("\n") !== wide.join("\n") ? own : null;
  const hasPicture = Boolean(picture || image);
  // Words lie on the picture only in these two looks.
  const onPicture = (look === "split" || look === "low") && hasPicture;
  const field = ground ?? (look === "behind" ? "accent" : look === "claim" ? "page" : undefined);
  const named = field === "page" || field === "ink" || field === "accent" ? field : undefined;

  const x = within(stand?.x ?? 62, 10, 90);
  // The object's shape, so that its box hugs it and it reaches the word on any screen.
  const aspect = imageWidth && imageHeight ? Math.round((imageWidth / imageHeight) * 1000) / 1000 : 0;
  const style = {
    "--gw-letters": longest(wide),
    "--gw-letters-phone": longest(phone ?? wide),
    "--gw-count": Math.max(1, wide.length),
    "--gw-count-phone": Math.max(1, (phone ?? wide).length),
    ...(look === "low" ? { "--gw-letters-word": longest(wide.flatMap((l) => l.split(/ +/))) } : null),
    ...(look === "behind"
      ? {
          "--gw-x": `${x}%`,
          "--gw-object-h": within(stand?.height ?? 56, 25, 80),
          "--gw-overlap": within(stand?.overlap ?? 0.25, 0, 0.8),
          ...(aspect ? { "--gw-aspect": aspect } : null),
        }
      : null),
    ...(field && !named ? { "--gw-poster-ground": field } : null),
    ...(ink ? { "--gw-poster-ink": ink } : null),
    ...(headerSpace ? { "--gw-header-space": headerSpace } : null),
    ...(focus ? { "--gw-focus": focus } : null),
    ...(phoneFocus ?? focus ? { "--gw-focus-phone": phoneFocus ?? focus } : null),
  } as CSSProperties;

  const classes = [
    "gw-poster",
    `gw-poster-${look}`,
    look === "split" && `gw-poster-${arrange}`,
    // The small text and the action stand low on the side the words leave free.
    look === "split" && (arrange === "corners" || wide.length % 2 === 0 ? "gw-poster-free-left" : "gw-poster-free-right"),
    look === "low" && `gw-poster-corner-${corner}`,
    look === "behind" && (x >= 50 ? "gw-poster-free-left" : "gw-poster-free-right"),
    look === "behind" && `gw-poster-align-${align}`,
    named && `gw-poster-ground-${named}`,
    onPicture && "gw-poster-on-picture",
    onPicture && shade && "gw-poster-shaded",
    onPicture && shade === "light" && "gw-poster-shade-light",
    !hasPicture && "gw-poster-bare",
    phone && "gw-poster-two",
  ].filter(Boolean).join(" ");

  const img = picture ?? (image ? (
    <img
      src={image}
      alt={imageAlt}
      width={imageWidth}
      height={imageHeight}
      loading={priority ? "eager" : "lazy"}
      fetchPriority={priority ? "high" : "auto"}
      decoding="async"
    />
  ) : null);
  const media = hasPicture ? (
    <div className={look === "behind" ? "gw-poster-object" : "gw-poster-media"}>
      {phoneImage && image && !picture ? (
        <picture>
          <source media="(max-width: 600px)" srcSet={phoneImage} />
          {img}
        </picture>
      ) : (
        img
      )}
    </div>
  ) : null;

  const action = children ?? (ctaLabel ? (
    <Link {...(linkComponent === "a" ? { href: ctaTo } : { to: ctaTo })} className="gw-poster-cta">
      {ctaLabel}
    </Link>
  ) : null);
  const aside = text || action ? (
    <div className="gw-poster-aside">
      {text ? <p className="gw-poster-text">{text}</p> : null}
      {action ? <div className="gw-poster-action">{action}</div> : null}
    </div>
  ) : null;

  // With `corners` the first half of the lines stands at the top and the rest at the bottom.
  const foot = Math.ceil(wide.length / 2);
  const lineClass = (i: number, count: number) =>
    ["gw-poster-line", i % 2 ? "gw-poster-even" : "gw-poster-odd", count > 1 && i === Math.ceil(count / 2) && "gw-poster-turn", i >= Math.ceil(count / 2) && "gw-poster-low-half"]
      .filter(Boolean).join(" ");

  const title = (
    <Title className="gw-poster-title">
      {/* Read by everyone, on every screen. On a narrow screen with its own lines it is only hidden from the eye. */}
      <span className="gw-poster-wide" data-foot={foot}>
        {wide.map((line, i) => (
          <span key={i} className={lineClass(i, wide.length)}>
            <span className="gw-poster-words">{line}</span>
            {i < wide.length - 1 ? " " : ""}
          </span>
        ))}
      </span>
      {phone ? (
        <span className="gw-poster-phone" aria-hidden="true">
          {phone.map((line, i) => (
            <span key={i} className={lineClass(i, phone.length)}>
              <span className="gw-poster-words" data-words={line} />
            </span>
          ))}
        </span>
      ) : null}
    </Title>
  );

  return (
    <section className={classes} style={style}>
      {look === "split" || look === "low" ? media : null}
      {onPicture && shade ? <div className="gw-poster-shade" aria-hidden="true" /> : null}
      <div className="gw-poster-stage">
        {title}
        {look === "behind" ? media : null}
        {aside}
        {look === "claim" ? media : null}
      </div>
    </section>
  );
}
