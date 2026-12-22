# web sticky-card-deck (React)

Numbered cards that pin one over another as the page scrolls. The covered card shrinks a little and is veiled; from 1280 px a rail of numbered links marks the active step. React 19. No script.

## Use

```tsx
import { StickyCardDeck } from "@kaigilb/gilbwebsitecode-react-sticky-card-deck";

<StickyCardDeck steps={[{ title: "We meet", body: "You tell us your goals.", tag: "Meeting 1" }, { title: "We build" }]} />
```

| Prop | Meaning |
|---|---|
| `steps` | `{ title, body?, tag? }[]`; keep titles distinct |
| `scaleBack?` | how much a covered card shrinks (default 0.045) |
| `veil?` | the veil at full cover (default 0.12, **the Vue unit: 0.5**) |
| `contentAttrs?` | attributes put on the tag row, title row and paragraph |
| `card?` | `({ step, index, number }) => content`, instead of the default content (the Vue slot) |
| `headingLevel?` | new: the title's level, default 3 |
| `railLabel?` | new: the rail's name for screen readers, default "Steps" |

## The veil

At 0.5 the body text of a partly covered card is about 2.2 to 1 while the visitor can stop and read it. At the default 0.12 the neutral colours keep body text at 5 to 1 on white (6 on dark) and the large number at 3.8 to 1. `veil={0.5}` gives the Vue look. Check your own colours before raising it.

## The list

Cards are a plain list, without pinning, rail or veil, on paper, with reduced motion and on a screen 512 px high or less (a phone held sideways).

## Keyboard and links

- The rail is real links. Each goes to a place just before its card, so the card comes to view uncovered.
- A card that holds the keyboard's focus comes to the front, without veil or shrinking, so focus is never hidden under a later card.

## Which browsers move, and what the others show

The effect is CSS scroll-driven animation (`animation-timeline`). It runs in browsers that support it (tried in Chrome only). A browser without it, paper, a visitor who asks for reduced motion and a page with scripts off all get the finished, still state with every word readable. There is no script, so nothing waits for one.

In a browser with `position: sticky` but no scroll-driven animation the cards still pin; they do not shrink, and the rail marks no step.

## Theme

`--site-block-bg` (card base and veil; cards must be opaque), `--site-block-fg`, `--site-block-muted`, `--site-block-accent`, `--site-block-heading-font`, `--site-block-heading-weight` (650), `--site-block-focus`, `--site-block-print-fg`.

The pin is `clamp(84px, 11vh, 120px)` from the top, room for a fixed header of about that height.

## Do not

- Do not put the deck inside an element with `overflow: hidden`, `auto` or `scroll`: the cards would not pin.
- Keep a card's content shorter than the screen less the pin: what is below the bottom edge of a pinned card is only seen as far as the screen reaches.
- The rail sits 4.9 rem left of the deck; give the deck that much margin from 1280 px.

## Changed

`coverProgress` and `activeStep` are no longer exported: the maths is CSS.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-sticky-card-deck`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-sticky-card-deck
cd web-units-react/sticky-card-deck && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-sticky-card-deck
cd <site> && npm install ./vendor/gilbwebsitecode-react-sticky-card-deck/kaigilb-gilbwebsitecode-react-sticky-card-deck-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite does this with no extra setting, also when it draws pages at build time.

## Source

Ported from web-units/sticky-card-deck.
