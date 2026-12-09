# Confetti

## What it does
A burst of small coloured paper bits flies out of a button when something is done. Keep it rare so it stays special.

## Copy
- Copy `style.css` to `src/styles/effects/confetti.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/confetti.css";`.
- Also copy `behavior.js` to `src/styles/effects/confetti.js` and import it where the block is: `import { attach } from "./styles/effects/confetti.js";`. Then call `attach(blockElement)` (optional `{ selector, count }`, default `[data-se-confetti]`, 28 bits). Keep the returned function and call it on cleanup. In React: `useEffect(() => attach(ref.current), [])`. Your code can also call `el.dispatchEvent(new Event("se-confetti", { bubbles: true }))` on the element.

## Apply
One place: put `se-confetti` on a block (or `<body>`) and `data-se-confetti` on the button that should throw it.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/confetti.css` and `confetti.js`, remove the `attach()` call and remove the class `se-confetti` (and any `se-confetti__` classes).

## Reduced motion
`attach()` does nothing; no confetti is made. Show a plain "Done" message instead.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
