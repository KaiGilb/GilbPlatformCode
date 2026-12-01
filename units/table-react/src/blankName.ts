/** The text with invisible format characters (U+200B–U+200D, U+2060, U+FEFF) removed. */
export function withoutInvisible(text: string): string {
  return text.replace(/[\u200B-\u200D\u2060\uFEFF]/g, "");
}

/** The name the blank row hands on: trimmed; "" when only spaces or invisible format characters (U+200B–U+200D, U+2060, U+FEFF) were typed. */
export function blankRowName(text: string): string {
  const visible = withoutInvisible(text).trim();
  return visible === "" ? "" : text.trim();
}
