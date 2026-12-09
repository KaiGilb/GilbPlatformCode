# Hero Section

## What it does
The big first block of a page: a headline, one line of text and one main button. Says what the app is for.

## Copy
- Copy `style.css` to `src/styles/effects/hero-section.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/hero-section.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-hero-section` on the first block of the page. Inside: `se-hero-section__title` (the h1), `se-hero-section__text` and one `se-hero-section__action` (a link or button).

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/hero-section.css`, and remove the classes `se-hero-section` and `se-hero-section__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
