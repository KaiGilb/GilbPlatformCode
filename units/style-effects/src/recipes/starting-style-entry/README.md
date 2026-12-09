# Entry From Nothing

## What it does
Menus, dialogs and list items fade and move in when they appear, and fade out when they close. Pure CSS (`@starting-style`); no script for the motion.

## Copy
- Copy `style.css` to `src/styles/effects/starting-style-entry.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/starting-style-entry.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-starting-style-entry` on the parent. Its direct children animate when they are added, un-hidden (`hidden`), opened (`dialog[open]`) or shown (`[popover]`).

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-starting-style-entry-from`: `below`, `above` or `scale` (default `below`; needs CSS style queries)
- `--se-starting-style-entry-duration`: how long it takes (default `250ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/starting-style-entry.css`, and remove the class `se-starting-style-entry`.

## Reduced motion
Things appear and disappear at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
