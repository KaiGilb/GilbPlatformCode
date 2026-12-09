# Odometer Digits

## What it does
Each digit of a number rolls up or down to its new value. Good for counters and prices. Screen readers get the whole number.

## Copy
- Copy `style.css` to `src/styles/effects/odometer.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/odometer.css";`.
- Copy `behavior.js` to `src/styles/effects/odometer.js`, import `attach` from it, and call it in a `useEffect` on the block that holds the numbers, with the detach as its cleanup.

## Apply
One place: `<span class="se-odometer" data-odometer="1,240">1,240</span>`, then call `attach(block)` once. Change the number by setting the `data-odometer` attribute.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-odometer-duration`: how long a roll takes (default `600ms`)
- `--se-odometer-direction`: `up` or `down` (default `up`; needs CSS style queries)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/odometer.css` and `odometer.js`, and remove the `attach()` call, and remove the class `se-odometer` and its `se-odometer__` parts.

## Reduced motion
The number is replaced at once, with no roll.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
