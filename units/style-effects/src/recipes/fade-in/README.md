# Fade In

## What it does
Content fades from clear to solid as it shows. The plainest way to make a change feel calm.

## Copy
- Copy `style.css` to `src/styles/effects/fade-in.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/fade-in.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-fade-in` on the block. It plays when the block is added to the page.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-fade-in-duration`: how long the fade lasts (default `300ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/fade-in.css` and remove the class `se-fade-in` (and any `se-fade-in__` classes).

## Reduced motion
No fade. The content is simply there.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
