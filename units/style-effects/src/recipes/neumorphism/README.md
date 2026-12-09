# Neumorphism

## What it does
Soft surfaces that look pushed out of the page by a light and a dark shadow. Buttons press in; fields are sunk.
The tone is made from `--paper` and `--ink`, so it follows light and dark.

## Copy
- Copy `style.css` to `src/styles/effects/neumorphism.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/neumorphism.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-neumorphism` on `<body>`; the page and every `.card`, `.panel` or `[data-surface]` share one soft tone. One place: put it on the element, inside an area of the same tone. Add `se-neumorphism__pressed` to sink an element.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-neumorphism-depth`: shadow distance (default `8px`)
- `--se-neumorphism-strength`: how dark the shadow is (default `22%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/neumorphism.css`, and remove the class `se-neumorphism`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
