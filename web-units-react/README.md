# web-units-react

Website parts in React 19. Each folder is one package of its own: its source, tests, style sheet and README. None depends on another, so rules they share are written in each.

A part is drawn completely in the built HTML page, so a visitor gets no script unless the part needs one. Colours, corners and fonts come from the same `--site-block-*` variables in every part.

## The parts

| Part (folder) | What it is | Script it needs in the browser |
|---|---|---|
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
| `image-gallery` | Pictures as a grid, one large with the rest, or in columns | none |
| `pricing` | Plans side by side or in rows | none |
| `score-scale-card` | Figures with a scale: typical and yours | none |
| `site-footer` | Brand, link columns, contact details and legal line | none |
| `site-logo` | Logo and name as one link | none |
| `testimonial` | A quote, or a list of quotes | none |
| `titled-section` | A headed band around your own content | none |

<!-- Rows for the other parts go in the table above, in name order. -->

## Using one

Each part's README says how to take it and what to pass it. In short: put the packed file in your site's `vendor/` folder, `npm install` it, and import the component. Your build must handle a CSS import from a package and TypeScript source (Vite does).

## Working on one

In the part's folder: `npm ci`, `npm test`, `npm run typecheck`, `npm run check:host-agnostic`.
