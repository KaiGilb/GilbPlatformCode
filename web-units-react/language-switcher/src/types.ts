/** One language the visitor can pick. */
export interface LanguageOption {
  /** The language's code, e.g. "nb": the link's `lang` and `hreflang`, and what `onSelect` gets. */
  code: string;
  /** The language's own name, e.g. "Norsk". Always drawn. */
  name: string;
  /**
   * A small picture beside the name: a built-in key (see `flagKeys`), or other text, drawn as a badge with its
   * first two letters. Optional, and never the only label. A flag stands for a country, not a language, so it is
   * data: the same "en" may show the US flag on one site and the British flag on another.
   */
  flag?: string;
}

/** The flags the unit can draw. */
export const flagKeys = ["us", "gb", "no", "de", "fr", "es"] as const;
