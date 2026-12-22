# web plan-picker (React)

Plans as cards a visitor picks, with an optional collapsed list of one-off price extras. **No script at all:** it is a radio group whose look follows `:checked`, and the extras are a native `<details>`. React 19 draws it. Ported from web-units/plan-picker.

It sends nothing itself. Put it inside your own form: the picked plan posts as `plan=<plan name>`, or under the `name` you give.

```tsx
import { PlanPicker } from "@kaigilb/gilbwebsitecode-react-plan-picker";

<form method="post" action="/api/enquiry">
  <PlanPicker label="Pricing" plans={[
    { name: "Start", price: "From 1 000", features: ["One page"] },
    { name: "Grow", price: "From 3 000", features: ["Ten pages"], featured: true, featuredNote: "Most chosen" },
  ]} />
  <button>Send</button>
</form>
```

## What you pass

| Prop | Meaning |
|---|---|
| `plans` | `{ name, price, features[], featured?, featuredNote? }[]`, plain text; keep names distinct |
| `label` | the group's accessible name |
| `name?` | the posted key, default `plan`. **Two pickers on one page need different names** |
| `extras?` | `{ heading?, teaser?, fromPrice?, openLabel?, closeLabel?, body?, items: { name, price, body? }[] }`; no items draws none |
| `headingLevel?` | 2 to 6, default 3 |
| `itemAttrs?` | attributes put on each card's wrapper and the extras wrapper |
| `align?` | the extras row `center` (default) or `start` |
| `modelValue?`, `onModelValueChange?`, `onPick?` | only where React runs. `onPick({ plan, byVisitor })` runs once at the start and on each change |

## How to take it

Package: `@kaigilb/gilbwebsitecode-react-plan-picker`. Pack the unit from a clone of this repository at a commit (`cd web-units-react/plan-picker && npm pack`), keep the packed file in the site's repository and install that file. The package ships TypeScript source and its own CSS file, so the site's build tool compiles both (Vite does).

## Theme

`--site-block-fg`, `--site-block-muted`, `--site-block-accent`, `--site-block-field-border`, `--site-block-heading-font`, `--site-block-heading-weight`, `--site-block-print-fg`.

## Different from the Vue unit

- The radios are named `plan` by default. The Vue unit made a name per instance, so a form could not know the posted key.
- A card's edge is darker (80 % of the muted colour) to reach 3 to 1.
- Print and forced colours keep the picked card marked.
- `v-model` and `pick` are `modelValue`, `onModelValueChange` and `onPick`, and need React in the browser.
- New: `align`.

## Do not

- Do not use it for a price that is owed the moment it is picked: nothing is charged or stored.
- Do not put markup in any text.
