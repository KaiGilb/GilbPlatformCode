# Border Beam

## What it does
A bright spot travels around a card's border. Use it to mark one featured card or a pro plan, not many cards at once.

## Copy
- Copy `style.css` to `src/styles/effects/border-beam.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/border-beam.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-border-beam` on the card. The card needs its own `border-radius`; the beam follows it.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-border-beam-beam`: the beam colour (default `#7c9cff`)
- `--se-border-beam-speed`: time for one lap (default `6s`)
- `--se-border-beam-width`: width of the lit border (default `2px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/border-beam.css`, and remove the class `se-border-beam`.

## Reduced motion
The beam stops and rests on the border.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
