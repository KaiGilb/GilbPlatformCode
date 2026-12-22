import type { ReactNode } from "react";

/** One point of a feature grid: its title, a line or two, an optional short icon text and picture. */
export interface Feature {
  title: string;
  description: string;
  /** A short text such as an emoji, hidden from screen readers. */
  icon?: string;
  /** A picture's address, drawn above the title, loaded lazily unless the grid has `priority`. */
  image?: string;
  /** The picture's text alternative. Default `""`: the title says what the tile is. */
  imageAlt?: string;
  imageWidth?: number;
  imageHeight?: number;
  /** The site's own picture, drawn instead of `image`. */
  picture?: ReactNode;
}
