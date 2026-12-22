import type { ReactNode } from "react";

export type TitledSectionHeadingLevel = "h1" | "h2" | "h3";
/** `bg` uses the page background; `alt` uses the alternating surface. */
export type TitledSectionTone = "bg" | "alt";
/** `lg` is 50px, and 100px from 768px. `sm` is 70px at every width. */
export type TitledSectionPadding = "lg" | "sm";
export type TitledSectionAlign = "center" | "start";

export interface TitledSectionProps {
  title: string;
  /** Heading element. Default `h2`. */
  headingLevel?: TitledSectionHeadingLevel;
  tone?: TitledSectionTone;
  padding?: TitledSectionPadding;
  /** Ornament image address. Empty (the default) draws no ornament. */
  ornamentSrc?: string;
  ornamentWidth?: number;
  ornamentHeight?: number;
  /** Draw the short rule under the heading. Default true. */
  rule?: boolean;
  align?: TitledSectionAlign;
  /** Inner max width. Default `1140px`. */
  maxWidth?: string;
  /** Set on the `<section>`; the heading's id is this plus `-title`. */
  id?: string;
  children?: ReactNode;
}
