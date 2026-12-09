# Slide In

## What it does
The children of a block glide in from a side or from below while they fade in, so the person sees where they came from.

## Copy
- Copy `style.css` to `src/styles/effects/slide-in.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/slide-in.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-slide-in` on the parent block. Its direct children slide in.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-slide-in-from`: `bottom`, `left`, `right` or `top` (default `bottom`). Needs CSS style queries; without them it slides from the bottom.
- `--se-slide-in-distance`: how far they travel (default `24px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/slide-in.css` and remove the class `se-slide-in` (and any `se-slide-in__` classes).

## Reduced motion
No slide. The children are simply there.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
