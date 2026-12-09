# Film Grain

## What it does
A fine grey noise over the page, like film. It sits on top, lets clicks through and never changes the layout.
The noise is an inline SVG in the CSS (`feTurbulence`); no image file, no request.

## Copy
- Copy `style.css` to `src/styles/effects/film-grain.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/film-grain.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-film-grain` on `<body>`. One place: put it on the block.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-film-grain-amount`: how visible the noise is (default `24%`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/film-grain.css`, and remove the class `se-film-grain`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
