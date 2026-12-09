# Progressive Disclosure

## What it does
Show the few things most people need and keep the rest behind a More link. Keeps screens calm. It uses the browser's own `<details>`, so the keyboard and screen readers work with no script.

## Copy
- Copy `style.css` to `src/styles/effects/progressive-disclosure.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/progressive-disclosure.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-progressive-disclosure` on a `<details>`: a `<summary>More options</summary>` and a `<div class="se-progressive-disclosure__more">` with the rarely used fields.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/progressive-disclosure.css`, and remove the classes `se-progressive-disclosure` and `se-progressive-disclosure__*` from the markup.

## Reduced motion
No motion. Nothing changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
