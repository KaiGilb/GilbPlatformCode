# Sticky Navigation

## What it does
The menu bar stays at the top while the page scrolls under it, softly see-through. Anchor links no longer hide under it.

## Copy
- Copy `style.css` to `src/styles/effects/sticky-navigation.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/sticky-navigation.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-sticky-navigation` on the `<nav>` or `<header>` that holds the menu. Mark the current page with `aria-current`.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/sticky-navigation.css`, and remove the classes `se-sticky-navigation` and `se-sticky-navigation__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
