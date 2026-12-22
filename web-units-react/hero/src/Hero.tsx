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
  /** The picture's text alternative. Default the title. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture (for example a responsive `<picture>`), drawn instead of `image`. */
  picture?: ReactNode;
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
}: HeroProps) {
  // A plain <a> takes the route as href; a router link component (React Router's Link) takes it as `to`.
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const linkProps = linkComponent === "a" ? { href: ctaTo } : { to: ctaTo };
  const hasImage = Boolean(picture || image);

  return (
    <section className="gw-hero">
      <div className={hasImage ? "gw-hero-inner gw-hero-has-image" : "gw-hero-inner"}>
        <div className="gw-hero-text">
          <h1 className="gw-hero-title">{title}</h1>
          {subtitle ? <p className="gw-hero-subtitle">{subtitle}</p> : null}
          {ctaLabel ? (
            <Link {...linkProps} className="gw-hero-cta">
              {ctaLabel}
            </Link>
          ) : null}
        </div>
        {picture ? (
          <div className="gw-hero-picture">{picture}</div>
        ) : image ? (
          <img
            className="gw-hero-image"
            src={image}
            alt={imageAlt || title}
            width={imageWidth}
            height={imageHeight}
            loading="eager"
            fetchPriority="high"
          />
        ) : null}
      </div>
    </section>
  );
}
