const THEME_VARS = [
  "--paper", "--paper-2", "--surface", "--surface-sunken", "--ink", "--ink-soft", "--ink-faint", "--line", "--line-2",
  "--accent", "--accent-ink", "--accent-soft", "--sel", "--r-sm", "--r-md",
];

/** The app's computed colours, radii and body font, so the frame looks like the app in light, dark and cvd. */
export function readTheme(): Record<string, string> {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const theme: Record<string, string> = {};
  for (const name of THEME_VARS) {
    const v = style.getPropertyValue(name).trim();
    if (v) theme[name] = v;
  }
  const font = getComputedStyle(document.body).fontFamily;
  if (font) theme.font = font;
  theme.scheme = root.getAttribute("data-theme") === "dark" ? "dark" : "light";
  return theme;
}
