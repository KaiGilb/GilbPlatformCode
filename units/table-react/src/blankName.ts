/** The name the blank row hands on: trimmed; "" when only spaces or invisible format characters (U+200B–U+200D, U+2060, U+FEFF) were typed. */
export function blankRowName(text: string): string {
  const visible = text.replace(/[​-‍⁠﻿]/g, "").trim();
  return visible === "" ? "" : text.trim();
}
