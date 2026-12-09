# Terminal CRT

## What it does
Mono text on a dark screen with a glowing phosphor tone. The screen stays dark in light and dark themes. Good for dev tools, logs and hacker-style pages.

## Copy
- Copy `style.css` to `src/styles/effects/terminal-crt.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/terminal-crt.css";`.
- No other file is needed; no package to install.

## Apply
One place: put `se-terminal-crt` on the block and `se-terminal-crt__text` on the text inside it.

## Choices
Set these custom properties on the same element (or a parent); each has a default in the CSS.
- `--se-terminal-crt-phosphor`: `classic` (green), `amber` or `mono` (white) (default `classic`)
- `--se-terminal-crt-glow`: size of the text glow (default `4px`)

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/terminal-crt.css`, and remove the class `se-terminal-crt` and `se-terminal-crt__text`.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
