# Inline Validation

## What it does
A field shows a tick or a message after the person leaves it, not while they type. Use it for sign-up and long forms.

## Copy
- Copy `style.css` to `src/styles/effects/inline-validation.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/inline-validation.css";`.
- No other file is needed; no package to install.

## Apply
Put `se-inline-validation` on the form. Each field: `<input class="se-inline-validation__field" required ... aria-describedby="id">` followed by `<small id="id" class="se-inline-validation__msg">message</small>` and `<span class="se-inline-validation__ok" aria-hidden="true">✓</span>`. For `as-you-type` give each field `placeholder=" "`. Use the normal HTML rules (`required`, `type="email"`, `pattern`).

## Choices
Set these custom properties on the same element; each has a default in the CSS.
- `--se-inline-validation-when`: `on-blur` or `as-you-type` (default `on-blur`). Needs CSS style queries; without them it is on-blur.
- `--se-inline-validation-tone`: `calm` or `strong` (default `calm`)

## Take it back
Remove the import from `src/main.tsx`, delete the copied file, remove the `se-inline-validation` classes.

## Reduced motion
No motion.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
