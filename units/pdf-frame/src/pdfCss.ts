// Kept apart from the PDF viewer so a test can reach it without loading PDF.js.

/** PDF.js's CSS with every picture it points at replaced, so it asks for no address at all. */
export function tameCss(css: string): string {
  return css.replace(/url\(\s*["']?images\/[^)]*\)/g, "none");
}
