# Neon Sign

## What it does
Text and borders glow like neon tubes on a dark panel. Good for headings, nightlife and gaming pages. Keep the text large and short.

## Copy
- Copy `style.css` to `src/styles/effects/neon-sign.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/neon-sign.css";`.
- No other file is needed; no package to install.

## Apply
One place: `<div class="se-neon-sign"><h2 class="se-neon-sign__text">Open late</h2></div>`.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-neon-sign-tube`: the tube colour (default `#ff4fd8`)
- `--se-neon-sign-glow`: size of the glow (default `12px`)
- `--se-neon-sign-flicker`: `off` or `slow` (default `off`; needs CSS style queries)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/neon-sign.css`, and remove the class `se-neon-sign` and `se-neon-sign__text`.

## Reduced motion
The flicker stops; the sign stays lit.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
