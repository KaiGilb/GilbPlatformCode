# Scroll Spy Nav

## What it does
The menu marks the section you are reading. Use it for docs, long forms and settings pages.

## Copy
- Copy `style.css` to `src/styles/effects/scroll-spy-nav.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/scroll-spy-nav.css";`.
- Copy `behavior.js` to `src/styles/effects/scroll-spy-nav.js` and call it once the page has rendered.

## Apply
Put `se-scroll-spy-nav` on the `<nav>`; each link is `<a href="#section-id">` for a section on the page. Call `attach(navElement)` in a `useEffect` and return the detach: `useEffect(() => attach(ref.current, { root: scrollBoxOrNull }), [])`. The current link gets `aria-current="location"`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-scroll-spy-nav-marker`: `bar`, `dot` or `bold` (default `bar`). Needs CSS style queries; without them it is a bar.
- `--se-scroll-spy-nav-active`: the marker colour (default `#3b5bdb`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied files, remove the `se-scroll-spy-nav` classes and the `attach()` call.

## Reduced motion
The marker moves at once, with no easing. The script still marks the right link.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
