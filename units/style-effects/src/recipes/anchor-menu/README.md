# Anchored Menu

## What it does
A menu opens right beside its button, flips to the other side near a screen edge and closes on an outside click or Escape.

## Copy
- Copy `style.css` to `src/styles/effects/anchor-menu.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/anchor-menu.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-anchor-menu__panel` and the attribute `popover` on the menu, give it an `id`, and give its button `popovertarget="that-id"`. Wrap both in `se-anchor-menu`. Browsers with anchor positioning put it next to the button; the others show it centred, still usable.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-anchor-menu-side`: `bottom`, `top` or `right` (default `bottom`)
- `--se-anchor-menu-gap`: space from the button (default `6px`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-anchor-menu` classes.

## Reduced motion
The menu appears at once, with no fade.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
