# web-units-react

Website parts in React 19. Each folder is one package of its own: its source, tests, style sheet and README. None depends on another, so rules they share are written in each.

A part is drawn completely in the built HTML page, so a visitor gets no script unless the part needs one. Colours, corners and fonts come from the same `--site-block-*` variables in every part.

## The parts

| Part (folder) | What it is | Script it needs in the browser |
|---|---|---|
| `app-store-button` | A "Get the app" link to an app store | none |
| `blog-post-card` | One post in a blog list, the whole card clickable | none |
| `comparison-list` | What is typical against what you do, row by row | none |
| `contact-form` | A contact form that sends with scripts off, and in place with them | optional: `enhance`, under 2 KB compressed, no React |
| `cta-section` | A band with a heading and a link to the next step | none |
| `device-frame` | A browser window or phone around a screenshot | none |
| `double-bezel` | A two-shell mount for a picture | none |
| `faq` | Questions that open in place; structured data as a function | none |
| `feature-grid` | One tile per point you make | none |
| `grain-overlay` | A faint film grain over the page | none |
| `hero` | The section that opens a page | none |
| `hide-on-scroll-header` | A page header that steps aside on the way down and returns on the way up | optional: `enhance`, under 2 KB compressed, no React |
| `image-gallery` | Pictures as a grid, one large with the rest, or in columns | none |
| `image-lightbox` | Pictures that open full screen; each is a link with scripts off | `enhance`, under 1.5 KB compressed; the viewer, under 8.5 KB, is fetched only when a picture is touched; no React |
| `language-switcher` | The languages of the site as links in a small list | optional: `enhance`, under 1 KB compressed, no React |
| `mega-menu` | A wide panel of links in columns, opened from the header | optional: `enhance`, under 1 KB compressed, no React |
| `newsletter-signup` | One email field and a button, a real form | optional: `enhance`, under 1 KB compressed, no React |
| `parallax-layer` | A layer that drifts a little against the scroll | none |
| `plan-picker` | Plans as cards a visitor picks, with optional price extras | none |
| `pricing` | Plans side by side or in rows | none |
| `score-scale-card` | Figures with a scale: typical and yours | none |
| `scroll-frame` | Content that fades and rises in as it is scrolled to | none |
| `scrub-text` | Lines of large text that brighten as the page scrolls | none |
| `section-heading` | A pill, a two-tone headline and a paragraph | none |
| `section-menu` | The site's menu: a button that says where you are, and a panel with every section | optional: `enhance`, under 2.5 KB compressed, no React |
| `share-buttons` | Share links, a copy-link button and the share sheet | optional: `enhance`, under 1.5 KB compressed, no React (the links work without it) |
| `shimmer-headline` | A headline that a highlight sweeps across once | `enhance` for the sweep, under 1 KB compressed, no React |
| `site-footer` | Brand, link columns, contact details and legal line | none |
| `site-logo` | Logo and name as one link | none |
| `sticky-card-deck` | Cards that pin and stack as the page scrolls | none |
| `testimonial` | A quote, or a list of quotes | none |
| `titled-section` | A headed band around your own content | none |
| `waitlist-form` | A waiting-list form that sends with scripts off | optional: `enhance`, under 2.5 KB compressed, no React; Turnstile only if you give it a site key |

## Using one

Each part's README says how to take it and what to pass it. In short: put the packed file in your site's `vendor/` folder, `npm install` it, and import the component. Your build must handle a CSS import from a package and TypeScript source (Vite does).

## Working on one

In the part's folder: `npm ci`, `npm test`, `npm run typecheck`, `npm run check:host-agnostic`.
