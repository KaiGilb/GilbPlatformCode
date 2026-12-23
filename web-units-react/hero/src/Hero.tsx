/**
 * The hero section that opens a web page: the headline in large type, an optional line under it, an
 * optional picture beside it and an optional button to the page's one main next step. A plain function
 * with no state and no effect, so a built page needs no script in the browser.
 */
import type { ElementType, ReactNode } from "react";
import "./hero.css";

export interface HeroProps {
  /** The headline, drawn as the page's one `<h1>`. */
  title: string;
  subtitle?: string;
  /** The button's words; no label, no button. */
  ctaLabel?: string;
  /** The button's route. Default `/contact/`. */
  ctaTo?: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** The picture's address. It loads eagerly, with high priority. */
  image?: string;
  /** The picture's text alternative. Default the title; `""` marks the picture as decoration. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture (for example a responsive `<picture>`), drawn instead of `image`. */
  picture?: ReactNode;
  /** A short line above the headline. */
  eyebrow?: string;
  /** A quiet second link beside the button. Drawn only with both its words and its route. */
  secondaryLabel?: string;
  secondaryTo?: string;
  /** Anything of the site's own, drawn under the buttons. */
  children?: ReactNode;
  /** Text alignment. Default: centred without a picture, at the start with one. */
  align?: "center" | "start";
  /** Headline size. `lg` and `xl` grow with the screen. Default `md`. */
  size?: "md" | "lg" | "xl";
  /** `split`: text and picture side by side on wide screens. `stacked`: the picture below, full width.
   * `cover`: the picture fills the section behind the text (needs a picture). Default `split`. */
  layout?: "split" | "stacked" | "cover";
}

export function Hero({
  title,
  subtitle,
  ctaLabel,
  ctaTo = "/contact/",
  linkComponent = "a",
  image,
  imageAlt,
  imageWidth,
  imageHeight,
  picture,
  eyebrow,
  secondaryLabel,
  secondaryTo,
  children,
  align,
  size = "md",
  layout = "split",
}: HeroProps) {
  // A plain <a> takes the route as href; a router link component (React Router's Link) takes it as `to`.
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const linkProps = (to: string) => (linkComponent === "a" ? { href: to } : { to });
  const hasImage = Boolean(picture || image);
  // Light text needs a picture and its shade behind it, so a cover without a picture is drawn as split.
  const cover = layout === "cover" && hasImage;

  const classes = [
    "gw-hero",
    cover && "gw-hero-cover",
    layout === "stacked" && "gw-hero-stacked",
    size !== "md" && `gw-hero-size-${size}`,
    align && `gw-hero-align-${align}`,
  ].filter(Boolean).join(" ");

  const cta = ctaLabel ? (
    <Link {...linkProps(ctaTo)} className="gw-hero-cta">
      {ctaLabel}
    </Link>
  ) : null;

  const media = picture ? (
    <div className="gw-hero-picture">{picture}</div>
  ) : image ? (
    <img
      className="gw-hero-image"
      src={image}
      alt={imageAlt ?? title}
      width={imageWidth}
      height={imageHeight}
      loading="eager"
      fetchPriority="high"
    />
  ) : null;

  return (
    <section className={classes}>
      {cover ? <div className="gw-hero-media">{media}</div> : null}
      <div className={hasImage && !cover ? "gw-hero-inner gw-hero-has-image" : "gw-hero-inner"}>
        <div className="gw-hero-text">
          {eyebrow ? <p className="gw-hero-eyebrow">{eyebrow}</p> : null}
          <h1 className="gw-hero-title">{title}</h1>
          {subtitle ? <p className="gw-hero-subtitle">{subtitle}</p> : null}
          {secondaryLabel && secondaryTo ? (
            <div className="gw-hero-actions">
              {cta}
              <Link {...linkProps(secondaryTo)} className="gw-hero-secondary">
                {secondaryLabel}
              </Link>
            </div>
          ) : (
            cta
          )}
          {children ? <div className="gw-hero-extra">{children}</div> : null}
        </div>
        {cover ? null : media}
      </div>
    </section>
  );
}
