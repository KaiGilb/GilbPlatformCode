# web image-lightbox (React)

Pictures that open full screen. Each one is a link to its large file, so it works with scripts off; with a script it grows from its place on the page and shrinks back when closed. React 19 draws it. Ported from web-units/image-lightbox.

## Turning it on

Put one attribute on the article:

```html
<article data-enhance="image-lightbox"> ... </article>
```

Every picture in it with alt text then opens, and together they form one set. Leave a picture out with `data-lightbox="off"` on it or around it. A picture inside a link is left alone: the link wins.

On a built page, run this from the site's script:

```ts
import { enhanceImageLightboxes } from "@kaigilb/gilbwebsitecode-react-image-lightbox/enhance";

enhanceImageLightboxes();
```

In a web app where React runs, the components do it themselves:

```tsx
import { ImageLightbox, LightboxScope } from "@kaigilb/gilbwebsitecode-react-image-lightbox";

<LightboxScope><article>...</article></LightboxScope>
<ImageLightbox src="/small.jpg" fullSrc="/large.jpg" alt="The harbour" group="trip" />
```

**With scripts off** only a picture that is a link can open. `ImageLightbox` draws that link. For Markdown or MDX pictures, add the build step `rehypeLightbox`, which makes each of them a link to its file:

```ts
import { rehypeLightbox } from "@kaigilb/gilbwebsitecode-react-image-lightbox/rehype";

mdx({ rehypePlugins: [rehypeLightbox] })
```

Without it, a plain picture in an article stays a plain picture until the script runs.

## What the visitor gets

- The file already on the page shows at once; the largest one takes its place when it is decoded. "Loading picture" appears only after half a second.
- Mouse: click the picture to zoom at that point and back, wheel or trackpad pinch zooms at the pointer, drag moves a zoomed picture, click outside or on Close closes.
- Touch: swipe sideways with the next picture beside it, swipe down to close, double tap to zoom, two fingers to pinch. Edges give a little and spring back. One tap hides or shows the controls.
- Keys: arrows, Home, End, Escape, `+`, `-`, `0`. Tab stays inside. Focus returns to the picture last shown, which is scrolled into view.
- Controls fade when nothing moves, and never while one of them has the focus.
- With reduced motion there is only a short fade.
- The page behind does not scroll or move.
- A picture is never shown larger than its real pixels at first (one picture pixel to one CSS pixel).

## Size

Two downloads, measured by `npm run check:size` (minified and gzipped):

| File | Limit | What |
|---|---|---|
| starter script (`./enhance`) | 1.5 KB | makes the pictures openable |
| viewer (fetched by the starter) | 8.5 KB, styles included | only when a pointer, finger or focus first reaches a picture |

A click that comes before the viewer has arrived is kept. If the viewer cannot be fetched, the click opens the large file. The viewer is close to its limit.

The site's build must split a dynamic `import()` into its own file (Vite does).

## What you pass

`ImageLightbox`:

| Prop | Meaning |
|---|---|
| `src`, `alt` | the picture and what it shows. No alt text: a plain picture that does not open |
| `fullSrc?` | the large file. Without it, the largest file in the picture's srcset of the type the browser uses, else `src` |
| `picture?` | the site's own `<picture>`, drawn instead of a plain img. Give `fullSrc` (or `src`) too, for the link |
| `group?` | pictures with the same name form one set |
| `caption?` | text under the large picture |
| `showCaption?`, `altAsCaption?` | default `true` and `false` |
| `maxZoom?` | default 4. A very tall or wide picture can always be zoomed to fill the screen |
| `disabled?` | a plain picture |
| `words?` | `open`, `dialog`, `close`, `previous`, `next`, `zoomIn`, `zoomOut`, `zoomReset`, `count` (`"{n} of {total}"`), `loading`, `loadFailed` |
| other `img` attributes | reach the picture |

`LightboxScope` takes `children`, `words`, `showCaption`, `altAsCaption` and `maxZoom`.

On hand-written HTML the same options are data attributes: `data-words` (JSON), `data-no-caption`, `data-alt-caption`, `data-max-zoom` on the article; `data-full` (the large file) and `data-caption` on a picture or its link.

**Caption:** the `figcaption` first, else `caption` / `data-caption` / `title`. Alt text is shown only with `altAsCaption`.

## Theme

- `--site-block-overlay` the ground (default `#0a0a0a`)
- `--site-block-on-overlay` text and controls (default `#fff`)
- `--site-block-focus`, else `--site-block-accent` the focus ring
- `--site-block-motion` the fade of the controls (default `200ms`)

Set them on `:root`: the viewer is appended to `<body>`. The opening and closing moves take 240 ms and are not themable.

## Back gesture, by browser

The phone's Back closes the picture and stays on the page. How depends on whether the browser has `CloseWatcher`:

- **It has it** (Chrome on Android): the back gesture is a close request that goes to the dialog. No history entry is added. A desktop Back button is not a close request: it leaves the page, and Escape closes.
- **It does not** (Safari, and any other browser without it): opening adds one history entry with the same address, and Back closes the picture. The entry keeps the fields of `history.state`. Closing any other way takes the entry away again, so one more Back leaves the page. While the entry is there `history.scrollRestoration` is `manual`, so the page does not jump; the old value is put back afterwards.

What follows from the history entry, where it is used:

- The page's own `popstate` listeners, a router's too, are told when it is taken away. The address is the same.
- After a reload while a picture is open, the entry is still there: the first Back stays on the same page. Opening a picture again uses that entry and adds none.
- A forward press after closing lands on the same page with nothing open.

## Different from the Vue unit

- `ProseImg` (Nuxt Content) is gone: `rehypeLightbox` and the article attribute do its job.
- `imageComponent` is now `picture`.
- `words.count` is a template, not a function, so it can sit in HTML. The word `fit` is gone: the fit button is an icon.
- A single picture is a link, not a button. `data-no-lightbox` is now `data-lightbox="off"`.
- The alt text is no longer the caption by default.
- Any wheel zooms, not only with Ctrl.
- `--site-block-z-overlay` is not read: a modal dialog is always on top.

## Not proven

Tried in Chrome on a Mac with emulated phones, with and without `CloseWatcher`. Back was also tried in Playwright's WebKit with a phone-sized window (its Back button, not a swipe). Not tried: a real iPhone or any real phone, Safari itself and its back swipe, Android's back gesture, Firefox, a screen reader.
