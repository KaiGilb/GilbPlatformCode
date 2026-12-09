# Copy Feedback

## What it does
A copy button turns into a tick and Copied for a moment after it copies. Use it for codes, links and keys.

## Copy
- Copy `style.css` to `src/styles/effects/copy-feedback.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/copy-feedback.css";`.
- Copy `behavior.js` to `src/styles/effects/copy-feedback.js`.

## Apply
Put `se-copy-feedback` on the button and `data-se-copy="text to copy"` (or `data-se-copy-from="#id"` to copy another element's text). Inside the button: `<span class="se-copy-feedback__idle">Copy</span><span class="se-copy-feedback__done"><span class="se-copy-feedback__tick" aria-hidden="true">✓</span><span class="se-copy-feedback__text">Copied</span></span>`. Call `attach(parentElement)` in a `useEffect` and return the detach. Screen readers hear "Copied" through a status line the script adds.

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-copy-feedback-label`: `both`, `tick` or `text` (default `both`). Needs CSS style queries; without them it shows both.
- `--se-copy-feedback-hold`: seconds shown (default `2s`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied files, remove the `se-copy-feedback` classes and the `attach()` call.

## Reduced motion
The tick does not pop in; the label still changes.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
