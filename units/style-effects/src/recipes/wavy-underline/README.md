# Wavy Underline

## What it does
A wavy line under words, with its own colour, thickness and gap. Good for hints, spelling cues or playful emphasis.

## Copy
- Copy `style.css` to `src/styles/effects/wavy-underline.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/wavy-underline.css";`.
- No other file is needed; no package to install.

## Apply
One place: wrap the words in `<span class="se-wavy-underline">words</span>`.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-wavy-underline-line`: the line colour (default `#e03131`)
- `--se-wavy-underline-thickness`: line thickness (default `2px`)
- `--se-wavy-underline-offset`: gap below the text (default `4px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/wavy-underline.css`, and remove the class `se-wavy-underline`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
