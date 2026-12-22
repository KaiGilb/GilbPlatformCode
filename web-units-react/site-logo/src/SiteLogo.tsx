/**
 * One link: an optional logo image and an optional wordmark. The site name is the link's name. When the
 * wordmark is shown the image's alt is empty, so the name is not spoken twice. A plain function, so a built
 * page needs no script.
 */
import type { ElementType } from "react";
import type { SiteLogoProps } from "./types";
import "./site-logo.css";

export function SiteLogo({
  name, href = "/", external = false, logoSrc = "", logoAlt = "", logoWidth = 32, logoHeight = 32,
  wordmark = "always", linkComponent = "a", picture, decorative = false,
}: SiteLogoProps) {
  const showImage = Boolean(picture) || logoSrc !== "";
  // No image: always show the name, so the link is never empty.
  const showWordmark = !decorative && (!showImage || wordmark === "always");
  const alt = showWordmark || decorative ? "" : logoAlt || name;

  const image = picture ? (
    // With the site's picture and no wordmark, the name is still the link's name.
    <span className="gw-logo-picture" role={alt ? "img" : undefined} aria-label={alt || undefined}
      aria-hidden={decorative || undefined}>{picture}</span>
  ) : logoSrc ? (
    <img className="gw-logo-img" src={logoSrc} alt={alt} width={logoWidth} height={logoHeight} decoding="async" loading="eager"
      aria-hidden={decorative || undefined} />
  ) : null;

  if (decorative) return image;

  const plain = external || linkComponent === "a";
  const Link = (plain ? "a" : linkComponent) as ElementType<Record<string, unknown>>;
  return (
    <Link {...(plain ? { href } : { to: href })} className="gw-logo">
      {image}
      {showWordmark ? <span className="gw-logo-name">{name}</span> : null}
    </Link>
  );
}
