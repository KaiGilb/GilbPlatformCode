import type { ReactNode } from "react";

/** One picture of a gallery: its address and its text alternative (say what it shows; "" only if decorative). */
export interface GalleryImage {
  src: string;
  alt: string;
  /** Words under the picture. */
  caption?: string;
  /** The picture's own size in pixels; it keeps `masonry` from jumping while pictures load. */
  width?: number;
  height?: number;
  /** The site's own picture, drawn instead of `src` and `alt`. */
  picture?: ReactNode;
}
