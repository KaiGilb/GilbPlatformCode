# Working on this site

A content website built with React, Vite, React Router and Tailwind. Every page is written as a
finished HTML file when the site is built. No server program makes pages, and a visitor gets no
script unless the page holds a part that needs one.

## Commands

| Command | What it does |
| --- | --- |
| `npm install` | install (first time) |
| `npm run dev` | work on the site at http://localhost:5195/ |
| `npm run build` | build into `dist/` and check it |
| `npm run preview` | serve `dist/` at http://localhost:5195/ |
| `npm test` | run the tests |
| `npm run typecheck` | check the types |
| `npm run lighthouse` | score every page as a phone (needs Google Chrome and a built site) |

Set `SITE_URL` (or `brand.identity.siteUrl` in `design-tokens.json`) before you publish.

In dev, a new file in `content/` is shown after the page has loaded in the browser. Restart
`npm run dev` to have it written by the server as the built site does. Dev has no `/api/contact`,
so sending the form in dev shows the failed line.

## Add a page

Add a file in `content/`. `content/news.md` becomes `/news/`. Each file starts with:

```
---
title: News
description: One or two sentences about this page.
---
```

Optional: `image` (a file name in `pictures/`), `imageAlt`, `noindex: true`, `order` (place in a list).
Give the page exactly one `# Heading`. A page with a `<Hero>` has none, because the Hero draws it.
Write links inside the site with a closing slash: `[About](/about/)`.

A `.mdx` file may use parts without an import: `Hero`, `Pricing`, `ContactForm`, `Picture`,
`PageList`, `OtherWays`, `Island`. The menu is in `site.config.ts`.

## Add a picture

Put a jpg, png or webp file in `pictures/`, then use it:

```
<Picture src="boat.jpg" alt="A blue boat" sizes="(min-width: 768px) 34rem, 100vw" />
```

The build makes the smaller sizes. Always write `alt` (use `alt=""` only for decoration). Mark the
one picture seen first on a page with `priority`.

## Add a part

Pick the lowest level that works.

1. **Plain HTML.** A component in `app/parts/`, added to `app/parts/mdx.tsx`. No script.
2. **A small plain script.** Give the element `data-enhance="name"` and write `app/enhance/name.ts`.
   It runs when the page has loaded. At most 5 KB compressed per page.
3. **React in the browser (an island).** Write a component as the default export of
   `app/islands/name.tsx`, and use `<Island name="name" props={{ start: 3 }} />`. The page gets the
   finished HTML; React loads when the part comes near the view (`eager` for at once). Props must
   be plain data. At most 130 KB compressed per page.

## Contact form

The server part is `functions/api/contact.ts` (Cloudflare Pages). Set the names in `.env.example`
in the host's settings. The bot check is closed by default: without `TURNSTILE_SECRET_KEY` nothing
is sent, unless you set `CONTACT_BOT_CHECK=off`. With Turnstile on, a visitor with scripts off
cannot send, because Turnstile is itself a script. Put an email address or phone in `contact` in
`site.config.ts`; the contact page and the failed page then show it.

## Rules the build enforces

`npm run build` fails and names the page and the rule.

- **G1 finished page:** one `h1`, a title, a description, a canonical link, share tags, a language,
  and at least 40 words in the main part (5 on the 404 page and the two answer pages).
- **G2 scripts:** only the scripts of the parts on that page, and within the size limits.
- **G3 pictures:** width, height and alt on every picture; the first picture is not loaded late;
  at most one is marked first; no picture file over 400 KB; no missing file.
- **G4 links:** every link leads somewhere, page links end with a slash, every `#anchor` exists.
- **G5 found:** the sitemap lists the pages to be found, titles and descriptions differ.
- **G6 instantly:** no stylesheet or font to wait for from elsewhere, no refresh, HTML at most
  100 KB compressed.

The build also stops when a text color cannot be read against its background.
