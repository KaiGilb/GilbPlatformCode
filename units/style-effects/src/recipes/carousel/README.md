# Carousel

## What it does
A row of slides with arrows, dots and a count such as 2 / 5, so people know how many there are. The row scrolls and snaps by itself, with touch, trackpad or the arrow keys.

## Copy
- Copy `style.css` to `src/styles/effects/carousel.css` in a Vite React app and import it once in `src/main.tsx`: `import "./styles/effects/carousel.css";`.
- Copy `behavior.js` to `src/styles/effects/carousel.js`: `import { attach } from "./styles/effects/carousel.js";`. Call `attach(document.querySelector(".se-carousel"))` for each carousel (in a `useEffect`; return the detach as its cleanup).

## Apply
- Put `se-carousel` on the block. Inside: `se-carousel__track` (give it `tabindex="0"`, `role="region"`, `aria-roledescription="carousel"` and an `aria-label`) holding `se-carousel__slide` blocks; then a `se-carousel__bar` with two `se-carousel__btn` buttons (`data-se-prev`, `data-se-next`, each with an `aria-label`), an empty `se-carousel__dots` and a `se-carousel__count`.
- To show more than one slide, set `--se-carousel-width` on the block, for example `48%`.

## Choices
None.

## Take it back
Remove the import from `src/main.tsx`, delete `src/styles/effects/carousel.css` and `carousel.js`, remove the `attach()` call, and remove the classes `se-carousel` and `se-carousel__*` from the markup.

## Reduced motion
Arrows jump with no gliding and the dots stop animating.

Colours come only from the app's style tokens (`--accent`, `--paper`, `--ink`, `--surface`, `--lines`, `--on-accent` for text on an accent fill, and optionally `--accent-ink` for accent-coloured text on the paper), each with a fallback. Light and dark follow the tokens; `html[data-theme="dark"]` needs no extra rule.
