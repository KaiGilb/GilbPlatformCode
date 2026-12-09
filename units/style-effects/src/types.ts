export type CategoryId = "basics" | "visual" | "lighting" | "animation" | "mouse" | "scrolling" | "typography" | "layout" | "ux" | "backgrounds" | "data";
export type Scope = "app" | "place" | "both";
export interface ChoiceOption {
  value: string;
  label: string;
}
export type ChoiceSpec =
  | { id: string; label: string; kind: "select"; options: readonly ChoiceOption[]; default: string }
  | { id: string; label: string; kind: "range"; min: number; max: number; step: number; unit: string; default: string }
  | { id: string; label: string; kind: "color"; default: string }; // default is a #rrggbb hex

export interface CategoryEntry {
  id: CategoryId;
  name: string;
  blurb: string; // one line, at most 80 characters
}

export interface StyleEntry {
  id: string; // kebab-case, unique, e.g. "glassmorphism"
  name: string; // Kai's name exactly, e.g. "Glassmorphism"
  short: string; // short text, e.g. "Frosted glass"
  category: CategoryId;
  scope: Scope; // A=app, P=place, B=both (from the Solution)
  instant: boolean; // the lightning flag
  added: boolean; // true for Kai-Zen's proposed additions and the Basics
  via: "recipe" | "style-runtime"; // "style-runtime" only for the 6 Basics
  about: string; // 1-2 plain sentences, at most 160 chars: what the person sees, and when to use it
  keywords: readonly string[]; // 2-5 lower-case search words
  choices: readonly ChoiceSpec[]; // 0-3; only where a choice really changes the look
  motion: "none" | "reduces" | "stops"; // what the recipe does under prefers-reduced-motion
  hasBehavior: boolean; // true when the recipe folder holds a behavior.js (from recipes/behaviors.generated.ts)
}

export interface PreviewProps {
  values: Readonly<Record<string, string>>;
  reducedMotion: boolean;
}
export type PreviewMap = Readonly<Record<string, (p: PreviewProps) => import("react").ReactElement>>;

/** Kept for compatibility. promptFor no longer prints repo or ref: the recipe is taken from the app's own library clone. */
export interface PromptContext {
  repo: string;
  ref: string;
}
