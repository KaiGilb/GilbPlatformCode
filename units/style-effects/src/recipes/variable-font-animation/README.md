# Variable Font Animation

## What it does
Text changes weight and width smoothly on hover and focus. Add `se-variable-font-animation--loop` for a slow breathing. Needs a font with a weight axis; most system fonts have one.

## Copy
- Copy `style.css` to `src/styles/effects/variable-font-animation.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/variable-font-animation.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-variable-font-animation` on the headline or menu item.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/variable-font-animation.css`, and remove the class `se-variable-font-animation`.

## Reduced motion
The change is instant, and the looping version stays at one steady weight.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
