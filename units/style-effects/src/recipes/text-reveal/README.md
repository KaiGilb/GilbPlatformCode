# Text Reveal

## What it does
Lines slide up out of a mask, one after another, once. A calm, clear way to open a section.

## Copy
- Copy `style.css` to `src/styles/effects/text-reveal.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/text-reveal.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-text-reveal` on the heading and wrap each line: `<span class="se-text-reveal__line"><span class="se-text-reveal__inner" style="--i: 0">First line</span></span>`.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/text-reveal.css`, and remove the class `se-text-reveal` with its parts.

## Reduced motion
The lines show at once, with no slide.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
