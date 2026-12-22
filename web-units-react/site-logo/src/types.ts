import type { ElementType, ReactNode } from "react";

/** When the site name is drawn beside the logo. */
export type SiteLogoWordmark = "always" | "when-no-logo" | "never";

export interface SiteLogoProps {
  /** The site name. Shown as the wordmark, and used as the image alt when the wordmark is not shown. */
  name: string;
  /** Where the logo goes. Default `/`. */
  href?: string;
  /** The address is outside this site's router: a plain `<a href>`, even when `linkComponent` was passed. */
  external?: boolean;
  /** Logo image address. Empty draws no image. */
  logoSrc?: string;
  /** Image alt used only when the wordmark is not shown. Empty falls back to `name`. */
  logoAlt?: string;
  /** The image's `width` attribute, in CSS pixels. Default 32. */
  logoWidth?: number;
  /** The image's `height` attribute, in CSS pixels. Default 32. */
  logoHeight?: number;
  /** When to show `name` as text. Default `always`. With no image the name always shows. */
  wordmark?: SiteLogoWordmark;
  /** Route link, given `to`. The string `a` (the default) is a plain anchor, given `href`. */
  linkComponent?: ElementType;
  /** The site's own picture, drawn instead of `logoSrc`. Give it an empty alt: this part names the link. */
  picture?: ReactNode;
  /** Draw only the image, hidden from screen readers, with no link and no wordmark. */
  decorative?: boolean;
}
