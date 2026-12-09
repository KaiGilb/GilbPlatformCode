# Text Marquee

## What it does
A line of words or logos that scrolls sideways forever. It pauses on hover and focus.

## Copy
- Copy `style.css` to `src/styles/effects/marquee.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/marquee.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-marquee` on the strip with one `se-marquee__track` inside. In the track put the items, then the same items again inside `<span class="se-marquee__copy" aria-hidden="true">`.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-marquee-speed`: time for one loop (default `24s`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/marquee.css`, and remove the class `se-marquee` with its parts.

## Reduced motion
The strip stands still, the copy is hidden and the person can scroll it sideways.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
