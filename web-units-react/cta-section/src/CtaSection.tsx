/**
 * A full-width band with one heading, an optional line and a link to the step the site wants the visitor to
 * take next. A plain function with no state and no effect, so a built page needs no script.
 */
import type { ElementType, ReactNode } from "react";
import "./cta-section.css";

export interface CtaSectionProps {
  title: string;
  subtitle?: string;
  ctaLabel: string;
  /** The link's route. Default `/contact/`. */
  ctaTo?: string;
  /** The host's route link, given `to`. Default a plain `<a>`, given `href`. */
  linkComponent?: ElementType;
  /** A quiet second link. Drawn only with both its words and its route. */
  secondaryLabel?: string;
  secondaryTo?: string;
  /** `accent`: the accent band. `quiet`: a faint tint. `picture`: a picture under a shade (needs one). */
  tone?: "accent" | "quiet" | "picture";
  image?: string;
  /** The picture's text alternative. Default `""`: a background picture is decoration. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
  /** The heading's level. Default 2. */
  headingLevel?: 1 | 2 | 3;
  /** Default `center`. */
  align?: "center" | "start";
}

export function CtaSection({
  title, subtitle, ctaLabel, ctaTo = "/contact/", linkComponent = "a", secondaryLabel, secondaryTo,
  tone = "accent", image, imageAlt = "", imageWidth, imageHeight, picture, headingLevel = 2, align = "center",
}: CtaSectionProps) {
  // A plain <a> takes the route as href; a router link component takes it as `to`.
  const Link = linkComponent as ElementType<Record<string, unknown>>;
  const linkProps = (to: string) => (linkComponent === "a" ? { href: to } : { to });
  const Heading = `h${headingLevel}` as "h1" | "h2" | "h3";
  // Light text needs a picture and its shade behind it, so without a picture the band stays accent.
  const covered = tone === "picture" && Boolean(picture || image);
  const classes = [
    "gw-cta",
    tone === "quiet" && "gw-cta-quiet",
    covered && "gw-cta-picture",
    align === "start" && "gw-cta-align-start",
  ].filter(Boolean).join(" ");
  const cta = <Link {...linkProps(ctaTo)} className="gw-cta-link">{ctaLabel}</Link>;
  return (
    <section className={classes}>
      {covered ? (
        <div className="gw-cta-media">
          {picture ?? <img src={image} alt={imageAlt} width={imageWidth} height={imageHeight} loading="lazy" />}
        </div>
      ) : null}
      <div className="gw-cta-inner">
        <Heading className="gw-cta-title">{title}</Heading>
        {subtitle ? <p className="gw-cta-subtitle">{subtitle}</p> : null}
        {secondaryLabel && secondaryTo ? (
          <div className="gw-cta-actions">
            {cta}
            <Link {...linkProps(secondaryTo)} className="gw-cta-secondary">{secondaryLabel}</Link>
          </div>
        ) : cta}
      </div>
    </section>
  );
}
