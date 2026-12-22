/**
 * Wrap an article: every picture in it opens full screen, and together they form one set. It adds no box.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { enhanceImageLightbox } from "./enhance";
import type { LightboxWords } from "./labels";
import "./image-lightbox.css";

export interface LightboxScopeProps {
  children?: ReactNode;
  words?: Partial<LightboxWords>;
  showCaption?: boolean;
  altAsCaption?: boolean;
  maxZoom?: number;
}

export function LightboxScope({ children, words, showCaption = true, altAsCaption = false, maxZoom }: LightboxScopeProps) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => (root.current ? enhanceImageLightbox(root.current) : undefined), []);
  return (
    <div
      ref={root}
      className="gw-box-scope"
      data-enhance="image-lightbox"
      data-no-caption={showCaption ? undefined : ""}
      data-alt-caption={altAsCaption ? "" : undefined}
      data-max-zoom={maxZoom}
      data-words={words ? JSON.stringify(words) : undefined}
    >
      {children}
    </div>
  );
}
