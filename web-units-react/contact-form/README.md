# web contact-form (React)

A contact form: labelled Name, Email and Message fields and a send button, optionally guarded by Cloudflare Turnstile. It is a real form, so it can send with scripts off; a small plain script makes it answer in place. React 19 draws it. It looks the same as the Vue unit `web-units/contact-form`.

## What this is

`<ContactForm />` draws `<form method="post" action="/api/contact" data-enhance="contact-form">` with the fields `name`, `email` and `message`, the button, a hidden trap field `website` for robots, and a polite live region for the answer.

**Script in the visitor's browser: no React is needed.** There are three ways it runs:

1. **Scripts off:** the browser posts the form the normal way and shows the page your server answers with.
2. **Built page:** the site's script calls `enhanceContactForms()`. That script is under 1 KB gzipped (the check `npm run check:size` fails above 2 KB).
3. **Web app where React runs:** the component calls the same script on its own form. Nothing else is needed.

Calling it twice on one form does not send twice.

With the script, the form checks the browser's own rules, sends `{ name, email, message, company?, turnstileToken }` as JSON by POST to the form's `action` (plus `website` only when something filled it), turns off the button and shows "Sending…", then writes the sent or failed line. It shows the sent line only for a 2xx answer whose body is not empty and is not a falsy JSON value (`false`, `0`, `null`, `""`). The fields keep what was typed. After every send it asks this form's own Turnstile widget for a new token.

## What this is not

- Not the server side. Your server receives the message, checks it and sends the mail. The secrets stay there.
- Not Turnstile's script: the page loads it, only where the form is.
- Not a newsletter signup.

## What your server must accept

| | With the script | Scripts off |
|---|---|---|
| Body | JSON | `application/x-www-form-urlencoded` |
| Fields | `name`, `email`, `message`, `company?`, `turnstileToken?`, `website?` | `name`, `email`, `message`, `company`, `website`, `cf-turnstile-response` |
| Answer | 2xx with a body, for example `{"ok":true}` | an HTML page for the visitor |

- Refuse a message whose `website` is not empty: people cannot see that field.
- `compact` has no Message field: with the script `message` is `""`, and a normal post has no `message` at all.
- With Turnstile, a visitor with scripts off has no token, because the widget is itself a script. Decide on the server whether to accept such a message.

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-contact-form`

Pack the unit from a clone of this repository at a commit, keep the packed file in the site's repository, and install that file:

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <site>/vendor/gilbwebsitecode-react-contact-form
cd web-units-react/contact-form && npm pack --pack-destination <site>/vendor/gilbwebsitecode-react-contact-form
cd <site> && npm install ./vendor/gilbwebsitecode-react-contact-form/kaigilb-gilbwebsitecode-react-contact-form-0.2.0.tgz
```

The package ships TypeScript source and its own CSS file, so the site's build tool must compile both. Vite 8 does this with no extra setting, also when it draws pages at build time.

Then draw it:

```tsx
import { ContactForm } from "@kaigilb/gilbwebsitecode-react-contact-form";

<ContactForm turnstileSiteKey={siteKey} />
```

and, on a built page without React, run this from the site's script:

```ts
import { enhanceContactForms } from "@kaigilb/gilbwebsitecode-react-contact-form/enhance";

enhanceContactForms();
```

Both functions return a function that takes the script off again.

## What you pass

| Prop | Meaning |
|---|---|
| `actionUrl?` | where the message is sent, default `/api/contact` |
| `turnstileSiteKey?` | the Turnstile site key (public); with it the widget's placeholder is drawn and its token sent |
| `labels?` | every word: `name`, `email`, `message`, `send`, `sending`, `sent`, `failed`, `company`, `optional` |
| `showCompany?` | draws an optional Company field, sent as `company`. Off by default |
| `requireName?`, `requireMessage?` | default `true`. Set `false` to make that field optional; its label then ends with the `optional` word. The Email stays required |
| `compact?` | Name and Email only, a full-width button, and a compact Turnstile widget |
| `send?` | replaces the default sender: `(body) => Promise`; it resolves with the answer and throws on failure. It works only where React runs |
| `size?` | `"md"` (default) or `"lg"`: larger labels, and fields and button at least 44 px high |
| `fullWidth?` | the form fills the width it is given instead of stopping at 32rem. The button keeps its own width (`compact` makes it full width) |

The script reads its words from the form's `data-send`, `data-sending`, `data-sent` and `data-failed`, so it knows no language.

## Theme

CSS variables on `:root`, with neutral fallbacks. Every website block in this library reads the same `--site-block-*` set.

- `--site-block-muted` secondary text and borders
- `--site-block-bg` the field background
- `--site-block-accent` the button
- `--site-block-on-accent` text on the button
- `--site-block-success` the sent line
- `--site-block-danger` the failed line
- `--site-block-radius` button and field corners (default `0.375rem`)
- `--site-block-field-border` the fields' border colour (default: 80 % of the muted colour, at least 3 to 1 against the field when the muted colour is readable as text)
- `--site-block-focus` the keyboard focus ring (default: the accent)
- `--site-block-print-fg` text and borders on paper (default `#1a1a1a`)

The styles are plain CSS in `src/contact-form.css`, imported by the component. Every class of the unit starts with `gw-contact`; the Turnstile placeholder keeps the class `cf-turnstile`, which Turnstile's script looks for. No Tailwind is needed.

Do not put the Turnstile secret or a mail key in the site's client code. Do not point `actionUrl` at another site's address.


## Keyboard, paper and forced colours

- The fields and the button show a 2 px ring when reached by keyboard.
- On paper all text is dark and the fields and button are outlined.
- In forced-colour mode the form uses the system colours.
- A word longer than the line breaks.

## Source

The Vue unit `web-units/contact-form` (0.2.1) in this repository, rewritten for React with the same look and options. Changed: it is a real form with named fields that posts without script; the sending moved into `src/enhance.ts`, which needs no framework; the script checks the browser's validity rules before it sends; the trap field is new.

Version 0.2.0 also darkens the field border (the Vue unit's was 30 % of the muted colour), breaks long words, and adds the focus, paper and forced-colour rules. It adds `size`, `fullWidth` and `--site-block-field-border`. The form draws no heading, so the heading variables of the other parts do not apply to it.
