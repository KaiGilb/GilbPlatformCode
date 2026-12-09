# Spring Animation

## What it does
Buttons press in and spring back; anything with `se-spring__pop` pops open with a small overshoot and settles.
It uses the CSS `linear()` easing; older browsers get a simple overshoot curve.

## Copy
- Copy `style.css` to `src/styles/effects/spring.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/spring.css";`.
- No other file is needed; no package to install.

## Apply
Whole app: put `se-spring` on `<body>`. Buttons get the spring. For a menu or popover put `se-spring__pop` on it and set `data-open="true"` while it is open.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-spring-feel`: `soft`, `medium` or `bouncy` (default `medium`). Set it on `<body>` or any parent of the things that move. It needs CSS style queries; where a browser lacks them, the feel stays `medium`.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/spring.css` and remove the class `se-spring` (and any `se-spring__` classes).

## Reduced motion
No spring. Buttons do not animate and the pop shows with a quick fade only.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
