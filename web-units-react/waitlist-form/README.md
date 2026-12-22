# web waitlist-form (React)

A waiting-list form: labelled questions, email required and the rest optional, choice questions as radio groups, an optional collection notice above the button, and an optional Cloudflare Turnstile check. It is a real form, so it sends with scripts off; a small plain script makes it check and answer in place. React 19 draws it. Ported from web-units/waitlist-form.

## Three ways it runs

1. **Scripts off:** the browser checks what is required and what must be an email address, posts the form the normal way and shows the page your server answers with.
2. **Built page:** the site's script calls `enhanceWaitlistForms()` from `./enhance`. About 2.4 KB gzipped (`npm run check:size` fails above 3 KB). No React is needed.
3. **Web app where React runs:** the component calls the same script itself.

```tsx
import { WaitlistForm } from "@kaigilb/gilbwebsitecode-react-waitlist-form";

<WaitlistForm page="pricing" notice={{ text: "We use these details only for the list.", linkLabel: "Privacy", linkHref: "/privacy/", after: "." }} />
```

```ts
import { enhanceWaitlistForms } from "@kaigilb/gilbwebsitecode-react-waitlist-form/enhance";

enhanceWaitlistForms();
```

With the script, the form runs the same `validate` as your server, marks each problem and focuses the first, sends JSON by POST to `actionUrl`, turns the button off while it sends, and on a truthy answer replaces the form with the thank-you and moves focus to its heading. A failure shows the error line and keeps every answer.

## What your server must accept

| | With the script | Scripts off |
|---|---|---|
| Body | JSON | `application/x-www-form-urlencoded` |
| Fields | the answers that are not empty, trimmed, `page`, `notice?`, `turnstileToken?`, `website` | every control by name, `page`, `notice?`, `website` |
| Answer | any 2xx | an HTML page for the visitor |

- Check again with `validate(fields, body)` and the same `fields`. A plain post sends empty answers as empty strings.
- Refuse a body whose `website` is not empty: it is a trap people cannot see.

## Turnstile

With `turnstileSiteKey`, Turnstile's script is added only when the visitor first touches the form (focus or pointer), and the widget is drawn into the form. A send waits up to `tokenWaitMs` (8 seconds) for the token. Do not add Turnstile's script yourself. The page's content policy must allow `https://challenges.cloudflare.com` for scripts and frames.

**With scripts off there is no token**, because the widget is itself a script. A server that requires the token refuses such a post. Decide on the server whether to accept it.

## What you pass

| Prop | Meaning |
|---|---|
| `fields?` | the questions, `WaitlistField[]`: `text`, `email`, `tel`, `textarea` or `choice` (`look`: `tiles` or `pills`; `columns`: 1 or 2). Default `defaultWaitlistFields` |
| `actionUrl?` | default `/api/waitlist` |
| `noScriptAction?` | where a plain post goes. Empty (default): the same address as `actionUrl` |
| `turnstileSiteKey?`, `turnstileScriptUrl?`, `tokenWaitMs?` | see above |
| `page?` | sent as `page`, so the record says where the person signed up |
| `labels?` | `submit`, `sending`, `optional`, `sentHeading`, `sentBody`, `failed`, `invalidEmail`, `required`, `tooLong` (with `{max}`) |
| `notice?` | `{ text, linkLabel?, linkHref?, after? }`. Its words, as shown, are sent as `notice` |
| `linkComponent?` | your route link for the notice, given `to` |
| `honeypot?` | `{ name, label }`, default `website`; `null` draws none |
| `maxWidth?` | default `40rem`; `none` removes the cap |
| `sentContent?` | your own thank-you. Put a heading with `tabIndex={-1}` in it for the focus |
| `headingLevel?` | the thank-you heading, default 2 |
| `send?`, `onSent?`, `onFailed?` | only where React runs. `send` resolves truthy when sent |

## Theme

`--site-block-fg`, `--site-block-muted`, `--site-block-field-bg`, `--site-block-bg`, `--site-block-accent`, `--site-block-cta`, `--site-block-on-cta`, `--site-block-on-accent`, `--site-block-cta-hover`, `--site-block-success`, `--site-block-danger`, `--site-block-radius`, `--site-block-motion`, `--site-block-heading-font`, `--site-block-heading-weight`, `--site-block-print-fg`.

## Different from the Vue unit

- The `sent` slot is `sentContent`; it is in the page, hidden, until sent, and it is not given the body (use `onSent`). The events are `onSent` and `onFailed`.
- A plain post goes to `actionUrl` by default (a built page has no server at its own address), and carries `page` and `notice`.
- With scripts off the browser checks required fields (the Vue form had `novalidate` in its HTML).
- The trap field is drawn by default.
- Turnstile loads on the first touch, not when the form comes near the screen.
- Borders of fields, tiles and pills are darker (80 % of the muted colour) to reach 3 to 1.
- Forced colours show the chosen answer with a heavy edge.

## Do not

- Do not put the Turnstile secret or a mail key in the site's client code.
- Do not point `actionUrl` at another site's address.
