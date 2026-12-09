# Page Transition

## What it does
When the app changes page, the old page fades up and away and the new one fades in. It uses the browser's view transitions, so the header can stay still.
Browsers without it just switch pages.

## Copy
- Copy `style.css` to `src/styles/effects/page-transition.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/page-transition.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-page-transition` on the page area (`<main>`), not on `<body>`. A multi-page site also copies `navigation.css` to `src/styles/effects/page-transition-navigation.css` and imports it once; it switches the transition on for ordinary links. In a single-page app wrap the change: `document.startViewTransition ? document.startViewTransition(() => navigate(path)) : navigate(path);` (with React Router: `navigate(path, { viewTransition: true })`).

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/page-transition.css` and remove the class `se-page-transition` (and any `se-page-transition__` classes).

## Reduced motion
No animation; pages switch at once.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
