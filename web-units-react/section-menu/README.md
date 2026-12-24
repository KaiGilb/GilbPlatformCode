# web section-menu (React)

A website's section menu: a header button that says where you are, and a large panel that opens at once on hover or tap, with the sections beside the pages of the section under the pointer. One column on a phone. The site passes its menu as data. React 19 draws it; a small plain script gives the behaviour. It looks the same as the Vue unit `web-units/section-menu`.

## What this is

**It works before the page's JavaScript runs, and with JavaScript off.** The server's HTML is a `<nav>` landmark (named "Site") holding every section and every page as plain links, inside a native `<details>`. Without the script the button is the `<summary>`: a click, a tap or Enter opens and closes the panel, and the panel shows every section's pages under their names.

**Script in the visitor's browser: no React is needed.** `src/enhance.ts` is about 2 KB gzipped (the check `npm run check:size` fails above 5 KB). On a built page the site's script calls `enhanceSectionMenus()`. In a web app where React runs, the component calls the same script itself, and a change of `currentPath` updates it and closes the panel. The open state is in the markup, not in React.

When the script starts it takes over what is already there: a panel the visitor opened stays open with focus on the section they are on, a menu nobody touched stays closed, and a pointer already resting on the button opens it. The menu never writes the address, so a reload or Back never opens it.

With the script:

- **The header button** shows the current section's name (a page in no section reads "Menu"). It opens the panel on pointer enter where the pointer can hover finely, and on click or tap everywhere. A click within 600 ms of a hover opening keeps it open; a later click closes it.
- **The panel** is always in the page and in the server's HTML. While closed it is `inert` and `aria-hidden`.
  - The sections, each a link to its page. The one you are on is marked "You are here". A page under a section counts as that section (`/blog/post` is in Blog).
  - "In <section>": the previewed section's pages. Resting the pointer on a section for 120 ms, or focusing it, previews it; a quick pass does not. Each opening starts from the section you are on.
  - "Also useful here": places a section names, for example another site.
  - A footer with "Press Esc to close" and the site's call to action.
- **A dimmed edge** below the site's header.
- **Four ways to close**: Close, Esc, the dimmed edge, or any link (and a change of page). Each gives focus back to the button.
- **Keyboard**: focus lands on the section you are on. Tab stays inside the panel: Close, every section, each followed (when previewed) by its pages and places, then the call to action, and round again. Tab skips a coming page or place; the arrows land on it. Up, Down, Home and End move between sections; the arrow that points at the pages goes into them and the other comes back (Right and Left as the part draws them, and in one column; turned round when your styles draw the pages left of the sections).
- **Phone** (under 600 px): one column, no hover preview, and the pages shown are those of the section you are on. A section with pages but no page of its own is a button that shows its pages. From 600 to 839 px there are two columns.
- Opening and closing fade over 90 ms; reduced motion turns this off.

Search engines find every section and every page in the HTML.

## What this is not

- Not the site's pages or words. The sections, pages, places and call to action are the site's data.
- Not the logo, the language switch or other header controls. The site's header keeps them, beside the button.
- Not the menu of an app. This is for websites.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-section-menu`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-section-menu
cd web-units-react/section-menu && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-section-menu
cd <site> && npm install ./vendor/gilbwebsitecode-react-section-menu/kaigilb-gilbwebsitecode-react-section-menu-0.1.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite 8 does this with no extra setting, also when it draws pages at build time.

Then draw it:

```tsx
import { SectionMenu } from "@kaigilb/gilbwebsitecode-react-section-menu";

<SectionMenu menu={menu} currentPath={path} />
```

and, on a built page without React, run this from the site's script:

```ts
import { enhanceSectionMenus } from "@kaigilb/gilbwebsitecode-react-section-menu/enhance";

enhanceSectionMenus();
```

The data:

```ts
const menu = {
  sections: [
    { id: "home", label: "Home", to: "/" },
    { id: "services", label: "Services", description: "What we do.", to: "/services/", also: ["shop"],
      links: [{ id: "services.web", label: "Websites", description: "Fast sites.", to: "/services/websites/" }] },
  ],
  places: [{ id: "shop", label: "Shop", href: "https://shop.example", newTab: true }],
  cta: { label: "Contact us", to: "/contact/" },
};
```

## What you pass

| Prop | Meaning |
|---|---|
| `menu` | `{ sections, places?, cta? }`. A section: `id`, `label`, `description?`, `to` (a route) or `href` (an address), `links?` (its pages), `also?` (place ids). A page or a place may be `coming`; a section may not, and one that says so anyway is left out |
| `currentPath` | the current page's path; it decides "You are here", and a change closes the menu. A `to` with a `#` (a place on a page) is never the current page |
| `linkComponent?` | the host's route link, given `to`; default a plain `<a href>` |
| `labels?` | any of the words the menu draws |
| `triggerText?` | what the button shows: `section` (default), the section you are in, or `menu`, the word `labels.menu`; its accessible name then begins with that word |
| `headingLevel?` | the level of the panel's headings, default 2 (the page lists use one lower) |
| `onNavigate?`, `onOpenChange?` | a link was chosen; the menu opened or closed. Only where React runs |
| `ref?` | gives `show()` and `close()` |

Without React, listen on the page for `gw-menu-navigate` (`{ id }`) and `gw-menu-open` (`{ open }`). `enhanceSectionMenu(element)` returns a function that takes the script off, with `show()` and `close()` on it.

## Theme

CSS variables on `:root` or the header. Each falls back to the matching `--site-block-*` variable of the library and then to a neutral value: `--section-menu-surface`, `--section-menu-fg`, `--section-menu-muted`, `--section-menu-accent`, `--section-menu-on-accent`, `--section-menu-radius`. Also `--section-menu-accent-text`, `--section-menu-line`, `--section-menu-soft`, `--section-menu-shadow`, and `--section-menu-edge` (the button's border, default the text colour mixed to at least 3 to 1). `--section-menu-top` is the header's height (default `4rem`); `--section-menu-z-scrim` and `--section-menu-z-panel` set the paint order (default 100 and 101). Headings take `--site-block-heading-font` and `--site-block-heading-weight`. Plain CSS in `src/section-menu.css`; every class starts with `gw-menu`.

## Keyboard, paper and forced colours

- Keyboard focus shows a ring. A long word breaks.
- On paper the panel is left out and the button stays. In forced-colour mode the panel and the current section keep an outline.

## Do not

- Do not list a page that is not built. `coming` is only for a page or place the owner names as coming.
- Do not hard-code the menu in the component; it is data.
- Do not test "closed" by the panel's absence: it is always in the page. Test `data-open`, and after the script `inert`.

## Checking it

`npm test`, `npm run typecheck`, `npm run check:size`, `npm run check:host-agnostic`, and `npm run check:browser`, which builds a small page and drives it in the Chrome on the machine (set `CHROME` to use another).

## Source

Ported from web-units/section-menu. Changed: the behaviour is a plain script instead of component state; the button's border is darker; the focus ring is an outline; `headingLevel` is new.
