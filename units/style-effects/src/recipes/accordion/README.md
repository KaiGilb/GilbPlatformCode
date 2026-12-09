# Accordion

## What it does
Headings that open and close their text, one by one. Good for questions and answers. It uses the browser's own `<details>`, so the keyboard and screen readers work with no script.

## Copy
- Copy `style.css` to `src/styles/effects/accordion.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/accordion.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-accordion` on the container. Each entry is `<details class="se-accordion__item" name="faq">` with a `<summary>` and a `<div class="se-accordion__body">`. The same `name` on all of them means only one is open at a time; leave `name` off to let several stay open.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/accordion.css`, and remove the classes `se-accordion` and `se-accordion__*` from the markup.

## Reduced motion
The smooth open and the turning plus sign stop; the answer simply appears.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
