# Reduced Motion

## What it does
Follows the system setting for less motion. When it is on, every animation and transition in the app ends at once, at its final state. Add it to every app.
For your own "calm mode" switch, add `se-reduced-motion--on` to `<body>`.

## Copy
- Copy `style.css` to `src/styles/effects/reduced-motion.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/reduced-motion.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-reduced-motion` on `<body>`.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/reduced-motion.css` and remove the class `se-reduced-motion` (and any `se-reduced-motion__` classes).

## Reduced motion
This recipe is the rule: animations run once in 0.01 ms, transitions take 0.01 ms, and smooth scrolling is off.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
