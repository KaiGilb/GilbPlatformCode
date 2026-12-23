# web newsletter-signup (React)

A newsletter signup band: one labelled email field and a button. It is a real form, so it sends with scripts off; a small plain script makes it answer in place. React 19 draws it. Ported from web-units/newsletter-signup.

**The website starter has no newsletter server today.** Until the site has one (its own, or a mail service's address), a press of the button shows the failed line, or with scripts off the server's error page.

## Three ways it runs

1. **Scripts off:** the browser checks the email address, posts the form the normal way and shows the page your server answers with.
2. **Built page:** the site's script calls `enhanceNewsletterSignups()` from `./enhance`. Under 1 KB gzipped (`npm run check:size` fails above 2 KB). No React is needed.
3. **Web app where React runs:** the component calls the same script itself.

```tsx
import { NewsletterSignup } from "@kaigilb/gilbwebsitecode-react-newsletter-signup";

<NewsletterSignup heading="Join the list" subtitle="One email a month." actionUrl="/api/newsletter" />
```

```ts
import { enhanceNewsletterSignups } from "@kaigilb/gilbwebsitecode-react-newsletter-signup/enhance";

enhanceNewsletterSignups();
```

## What your server must accept

The address is `actionUrl` (default `/api/newsletter`).

| | With the script | Scripts off |
|---|---|---|
| Method | POST | POST |
| Body | JSON: `{ "email": "a@example.test" }` | `application/x-www-form-urlencoded`: `email=a%40example.test&website=` |
| Trap field `website` | sent only when something filled it | always sent, empty from a person |
| Answer | any 2xx means subscribed, anything else means failed | **an HTML page for the visitor** (for example "Thank you"), or a redirect to one |

- Tell the two apart by the request's `content-type`. A JSON answer to a plain post shows the visitor raw JSON.
- Refuse a signup whose `website` is not empty: people cannot see that field.
- Check the address again on the server, and limit how often one visitor can post.

## What you pass

| Prop | Meaning |
|---|---|
| `heading?`, `subtitle?` | the band's heading and line |
| `actionUrl?` | default `/api/newsletter` |
| `buttonLabel?` | default "Subscribe" |
| `labels?` | `email` (the field's hidden label), `placeholder`, `subscribed`, `failed` |
| `headingLevel?` | default 2 |
| `align?` | `center` (default) or `start` |
| `send?` | only where React runs: replaces the sender; resolves on success, throws on failure |

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-newsletter-signup`. Pack the unit from a clone of this repository at a commit (`cd web-units-react/newsletter-signup && npm pack`), keep the packed file in the site's repository and install that file. The package ships TypeScript source and its own CSS file, so the site's build tool compiles both (Vite does).

## Theme

`--site-block-fg`, `--site-block-muted`, `--site-block-bg`, `--site-block-accent`, `--site-block-on-accent`, `--site-block-success`, `--site-block-danger`, `--site-block-radius`, `--site-block-placeholder`, `--site-block-field-border`, `--site-block-focus`, `--site-block-print-fg`, `--site-block-heading-font`, `--site-block-heading-weight`.

## Different from the Vue unit

- The button darkens a little on hover. The Vue unit faded it to 0.9, which took white words on the default accent under 4.5 to 1.
- The form is a real form with `method` and `action`, and a `name` on the field, so it sends with scripts off.
- A trap field for robots.
- The field and the button are at least 44 px high, the field's border is darker (80 % of the muted colour) to reach 3 to 1, the placeholder uses the muted colour unless set, and the row wraps on narrow screens.

## Do not

- Do not point `actionUrl` at an address you have not read; the browser posts the visitor's email there.
- Do not sign anyone up without their press of the button.
