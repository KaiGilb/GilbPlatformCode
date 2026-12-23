# web reveal (React)

Content that fades and rises into place as it scrolls into view. React 19. No script. It takes the place of the Vue unit `web-units/scroll-frame`.

## Where the scroll bus went

The Vue unit had two things: a frame-by-frame scroll feed (`useScrollFrame`) that other effects subscribed to, and a fade-up reveal. CSS can now tie an animation to the scroll position by itself, so no feed is needed and there is none here. `useScrollFrame` and `useReveal` have no replacement. The other React scroll parts each carry their own CSS (`parallax-layer`, `scrub-text`, `section-heading`, `sticky-card-deck`); `shimmer-headline` has its own small script.

## Use

```tsx
import { Reveal } from "@kaigilb/gilbwebsitecode-react-scroll-frame";

<Reveal as="section"><h2>Our work</h2></Reveal>
<Reveal as="ul" stagger>{items.map((t) => <li key={t}>{t}</li>)}</Reveal>
```

| Prop | Meaning |
|---|---|
| `as?` | the element, default `div`. Other attributes (`id`, `className`, `style`) are passed on |
| `delay?` | 0 to 5 steps that the start waits; each step is a little more scrolling (default 0) |
| `distance?` | how far the content rises, px (default 24) |
| `stagger?` | each direct child is revealed on its own, starting a step after the one before, at most 5 steps |

## Do not wrap what the visitor waits for

**Do not wrap the first section of a page, or the page's largest picture.** That is what the visitor came for and waits to see. A wrapped element that the bottom edge cuts when the page opens is shown faded, or not at all, until the visitor scrolls, so the page looks slow or empty, and the measured loading time of the largest content can get worse. Start using `Reveal` from the second section down.

## How it differs from the Vue unit

- It follows the scroll instead of playing once for 1 second: scrolling back takes it away again.
- It starts when the element comes over the bottom edge, not at 92 % of the screen height. It is finished when the element is wholly on screen, or after 10 rem of it, whichever comes first.
- So anything wholly on screen is at full strength, also at the very end of a page. An element cut by the bottom edge can be partly faded while the page stands still. That includes one cut by the edge when the page is first opened.
- `data-reveal` children are not used: wrap what should move, or use `stagger`.
- `tag` is now `as`.

Whatever holds the keyboard's focus is shown at once.

## Which browsers move, and what the others show

The effect is CSS scroll-driven animation (`animation-timeline`). It runs in browsers that support it (tried in Chrome only). A browser without it, paper, a visitor who asks for reduced motion and a page with scripts off all get the finished, still state with every word readable. There is no script, so nothing waits for one.

It is also off in forced colours.

## Do not

- Do not put it inside an element with `overflow: hidden`, `auto` or `scroll` that has content of its own to scroll: the reveal would follow that box instead of the page. Use `overflow: clip` to cut off.
- Do not wrap something that holds a `position: fixed` element.
- An inline element (a `span`) cannot move; make it a block.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-scroll-frame`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-scroll-frame
cd web-units-react/scroll-frame && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-scroll-frame
cd <site> && npm install ./vendor/gilbwebsitecode-react-scroll-frame/kaigilb-gilbwebsitecode-react-scroll-frame-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite does this with no extra setting, also when it draws pages at build time.

## Source

Ported from web-units/scroll-frame.
