/**
 * One picture that opens full screen: a link to the large file, so it works with scripts off. The script
 * (`enhance.ts`) opens the viewer in place. It draws the site's own `<picture>` when given one.
 */
import { useEffect, useRef, type ImgHTMLAttributes, type ReactNode } from "react";
import { enhanceImageLightbox } from "./enhance";
import type { LightboxWords } from "./labels";
import "./image-lightbox.css";

export interface ImageLightboxProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, "alt" | "src"> {
  /** The picture's file. Not needed when `picture` is given together with `fullSrc`. */
  src?: string;
  /** What the picture shows. No alt text means decoration: it stays a plain picture. */
  alt: string;
  /** The large file. Default `src` (and, with a srcset, its largest file). */
  fullSrc?: string;
  /** The text under the large picture. A `figcaption` around it comes first. */
  caption?: string;
  /** The site's own picture (for example a responsive `<picture>`), drawn instead of a plain img. */
  picture?: ReactNode;
  /** Pictures with the same group name form one set. */
  group?: string;
  words?: Partial<LightboxWords>;
  showCaption?: boolean;
  /** Show the alt text as the caption when there is no other. */
  altAsCaption?: boolean;
  /** The largest zoom as a multiple of the fitted size. Default 4. */
  maxZoom?: number;
  /** Keep it a plain picture. */
  disabled?: boolean;
}

export function ImageLightbox({
  src, alt, fullSrc, caption, picture, group, words, showCaption = true, altAsCaption = false, maxZoom, disabled = false, ...img
}: ImageLightboxProps) {
  const link = useRef<HTMLAnchorElement>(null);
  const href = fullSrc || src;
  const on = !disabled && !!alt.trim() && !!href;

  useEffect(() => (on && link.current ? enhanceImageLightbox(link.current) : undefined), [on]);

  const picked = picture ?? <img {...img} src={src} alt={alt} />;
  if (!on) return picked;
  return (
    <a
      ref={link}
      className="gw-box-link"
      href={href}
      aria-label={`${alt.trim()}, ${words?.open ?? "open larger"}`}
      aria-haspopup="dialog"
      data-enhance="image-lightbox"
      data-lightbox=""
      data-full={fullSrc}
      data-lightbox-group={group}
      data-caption={caption}
      data-no-caption={showCaption ? undefined : ""}
      data-alt-caption={altAsCaption ? "" : undefined}
      data-max-zoom={maxZoom}
      data-words={words ? JSON.stringify(words) : undefined}
    >
      {picked}
    </a>
  );
}
