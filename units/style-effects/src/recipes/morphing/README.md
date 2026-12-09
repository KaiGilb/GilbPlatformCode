# Morphing

## What it does
A round button with a plus turns into a rounded square with a cross when it is open, and back again.

## Copy
- Copy `style.css` to `src/styles/effects/morphing.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/morphing.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-morphing` on a `<button>` that has `aria-expanded`, with `<span class="se-morphing__icon" aria-hidden="true"></span>` inside. Your code flips `aria-expanded`; the CSS does the rest.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/morphing.css` and remove the class `se-morphing` (and any `se-morphing__` classes).

## Reduced motion
The shape and the icon change at once, with no glide.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
