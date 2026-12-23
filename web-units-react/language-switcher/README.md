# web language-switcher (React)

A button with the current language's name that opens a short list of links to the same page in the other languages. React 19 draws it.

## What this is

`<LanguageSwitcher languages current hrefFor />` draws a native `<details>` with plain links, each with `lang` and `hreflang`.

**It works with JavaScript off.** The script only adds closing on Escape (with focus back on the button), closing on a press or focus outside, and the arrow keys, Home and End. It is under 1 KB gzipped (the check fails above 2 KB), and no React is needed in the visitor's browser.

The language's name is always visible. A flag is an extra and never the only label.

## What this is not

- Not the translation, and not the addresses. `hrefFor` says where each language lives.
- It does not remember the choice and does not redirect anyone.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-language-switcher`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-language-switcher
cd web-units-react/language-switcher && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-language-switcher
cd <site> && npm install ./vendor/gilbwebsitecode-react-language-switcher/kaigilb-gilbwebsitecode-react-language-switcher-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite 8 does this with no extra setting, also when it draws pages at build time.

Then draw it:

```tsx
import { LanguageSwitcher } from "@kaigilb/gilbwebsitecode-react-language-switcher";

<LanguageSwitcher
  languages={[{ code: "en", name: "English", flag: "gb" }, { code: "nb", name: "Norsk", flag: "no" }]}
  current="en"
  hrefFor={(code) => `/${code}/about/`}
/>
```

and, on a built page without React:

```ts
import { enhanceLanguageSwitchers } from "@kaigilb/gilbwebsitecode-react-language-switcher/enhance";

enhanceLanguageSwitchers();
```

## What you pass

| Prop | Meaning |
|---|---|
| `languages` | `{ code, name, flag? }`. Built-in flags: `us`, `gb`, `no`, `de`, `fr`, `es`; other text is drawn as a two letter badge |
| `current` | the code of the page's language |
| `hrefFor?` | the address of this page in another language; default `/<code>/` |
| `onSelect?` | a language was chosen (only where React runs). Without `hrefFor` the items are buttons, which need script |
| `buttonLabel?`, `listLabel?` | names for screen readers; `{name}` becomes the current language's name |
| `placement?` | `end` (default) or `start`: which side the list lines up with |
| `linkComponent?` | the host's route link, given `to` |
| `renderFlag?` | your own picture for a language. Give a picture (an `svg` or an `img` with empty `alt`), not words: words would be read as part of the button and no longer match its name |

## Theme

`--site-block-bg`, `--site-block-fg`, `--site-block-muted`, `--site-block-accent`, `--site-block-motion`, `--site-block-z-popover`. Plain CSS in `src/language-switcher.css`; every class starts with `gw-lang`.

## Keyboard, paper and forced colours

- The button and each language are at least 44 px high and show a ring for keyboard focus.
- On paper only the current language is printed.

## Source

Ported from web-units/language-switcher. Changed: it is a `<details>` with links, so it works without script; the name is always visible; larger targets; the Vue slot `flag` is now `renderFlag`.
