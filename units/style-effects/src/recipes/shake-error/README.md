# Shake On Error

## What it does
A field or card shakes once when the input is wrong. Always show the error text too; the shake only draws the eye.

## Copy
- Copy `style.css` to `src/styles/effects/shake-error.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/shake-error.css";`.
- Copy `behavior.js` to `src/styles/effects/shake-error.js`, import `attach` from it, and call it in a `useEffect` on the form, with the detach as its cleanup.

## Apply
Put `se-shake-error` on the form, then call `attach(form)` once. A field shakes when it fires `invalid`, or when its `aria-invalid` becomes `"true"`.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-shake-error-strength`: how far it moves (default `6px`)
- `--se-shake-error-duration`: how long it shakes (default `400ms`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/shake-error.css` and `shake-error.js`, and remove the `attach()` call, and remove the class `se-shake-error`.

## Reduced motion
No shake. The outline on the invalid field and your error text still show.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
