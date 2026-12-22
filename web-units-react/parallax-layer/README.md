# web parallax-layer (React)

A plane whose content drifts a little against the scroll, for depth. React 19. No script.

## Use

```tsx
import { ParallaxLayer } from "@kaigilb/gilbwebsitecode-react-parallax-layer";

<section style={{ overflow: "clip" }}>
  <ParallaxLayer rate={0.12}><img src="/hills.jpg" alt="" /></ParallaxLayer>
  <ParallaxLayer decorative={false} rate={0.05}><p>Text a reader must read.</p></ParallaxLayer>
</section>
```

| Prop | Meaning |
|---|---|
| `rate?` | default 0.12. Positive lags the scroll, negative leads it. Keep to 0.05 to 0.2 |
| `decorative?` | default true: hidden from screen readers, out of reach of mouse and keyboard. Pass `false` for real content |
| `tag?` | the outer element, default `div` |
| `innerClass?` | classes for the moving element |
| `className?` | classes for the outer element (new) |

The offset is the same as the Vue unit's: the distance of the layer's centre from the screen's centre, times `rate`. It uses `100vh` for the screen height, so on a phone whose toolbar is showing it can differ from the Vue unit by a few pixels.

## Must

The parent that cuts off the overflow must use `overflow: clip`, **not `overflow: hidden`**. `hidden` makes a scroll box, and the layer would follow that box instead of the page and not drift. The Vue unit's example used `hidden`; change it when you move over.

## Which browsers move, and what the others show

The effect is CSS scroll-driven animation (`animation-timeline`). It runs in browsers that support it (tried in Chrome only). A browser without it, paper, a visitor who asks for reduced motion and a page with scripts off all get the finished, still state with every word readable. There is no script, so nothing waits for one.

## Theme

No variables. Only the inner box is moved (`translate`), so nothing around it shifts.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-parallax-layer`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-parallax-layer
cd web-units-react/parallax-layer && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-parallax-layer
cd <site> && npm install ./vendor/gilbwebsitecode-react-parallax-layer/kaigilb-gilbwebsitecode-react-parallax-layer-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite does this with no extra setting, also when it draws pages at build time.

## Source

Ported from web-units/parallax-layer.
