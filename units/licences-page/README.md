# licences-page

## What this is

An 'Open-source licences' page that loads licences.json and lists each part with its version, licence and full text.

It is the page side of `licences-build`: the Vite plugin there writes `licences.json` at the root of the build; this page fetches it once when it opens and draws one row per part. A row shows the part's name and version (a button), its licence, and a "Source" link when the source is a web address. Pressing the name opens the part's full licence text, and a second press closes it. A part that came with no text says so. When the list cannot be loaded the page says so. A part that is not an npm package of its own (a decoder, a table) shows the package it comes in as a hover title.

- `OpenSourceLicencesPage({ back?, url? })` fetches and draws.
- `LicencesView({ load, back? })` draws a state of the load (`loading`, `failed`, `ready` with the file), apart from the fetch, so every state can be shown without a network.
- The words are exported: `LICENCES_HEADING`, `LICENCES_LINE`, `LICENCES_LOAD_FAILED`, `LICENCE_NO_TEXT`; and `LICENCES_URL`, the default address.

## What this is not

- Not the list. It does not read `node_modules`; `licences-build` makes `licences.json`.
- Not a router page. It has no router dependency: where the app's page had a link back to the app, it takes a `back` element and draws it, or nothing.
- Not a legal text. It shows what the file holds.

## How to take it

Package: `@kaigilb/gilbplatformcode-licences-page`. Run `node scripts/peers.mjs units/licences-page` in the library; it prints the full install line:

```
npm install --install-links react@^19.0.0 <path-to-the-library>/units/licences-page
```

Put `install-links=true` in your `.npmrc`, so the unit is installed as a copy.

**Vite.** The default address is `` `${import.meta.env.BASE_URL}licences.json` ``, which is a Vite value. In a Vite app that is the file `licences-build` writes. Add `"types": ["vite/client"]` to your `tsconfig.json` (or the `/// <reference types="vite/client" />` line Vite apps already have), so `import.meta.env` is typed. In another bundler give the page its `url` (below).

### Styling

Tailwind utility classes over CSS variables, no stylesheet of its own. With Tailwind v4, add the unit's source to the scan: `@source "<path>/units/licences-page/src";`. The page must define these variables (all four are read):

`--ink` (the heading, the line, the name buttons, the text, the back element when it uses it), `--ink-soft` (the licence name and the loading line), `--line-2` (the border above each row), `--bad-ink` (the "could not be loaded" line). The classes use Tailwind's arbitrary-value form `text-[var(--ink)]`. Themes: the page follows whatever your variables hold; it has no theme of its own.

## Examples

A route in a React Router app, with a link back (the host draws it, the unit has no router):

```tsx
import { Link } from "react-router-dom";
import { OpenSourceLicencesPage } from "@kaigilb/gilbplatformcode-licences-page";

<Route path="/licences" element={<OpenSourceLicencesPage back={<Link to="/">Back to the app</Link>} />} />
```

The page at another address (no `back` link):

```tsx
<OpenSourceLicencesPage url="/legal/licences.json" />
```

Signatures (against the source app's):

| Function | Source | This unit |
| --- | --- | --- |
| `OpenSourceLicencesPage` | `OpenSourceLicencesPage()` | `OpenSourceLicencesPage({ back, url }: { back?: ReactNode; url?: string })` |
| `LicencesView` | `LicencesView({ load }: { load: Load })` | `LicencesView({ load, back }: { load: Load; back?: ReactNode })` |
| `useLicences` (not exported) | `useLicences(): Load` | `useLicences(url: string = LICENCES_URL): Load` |

## What the host must supply

- `back?: ReactNode`: what the page draws after the list, in the place the app's "Back to GilbApp" link was. It replaces `<Link to="/" ...>Back to GilbApp</Link>` (source line 90) and so the `react-router-dom` import (line 2). Absent: nothing is drawn.
- `url?: string`: where to fetch the list. Default `LICENCES_URL`, `` `${import.meta.env.BASE_URL}licences.json` `` (source line 20). The page asks with `credentials: "omit"` and `cache: "no-cache"`, as the source did.
- The CSS variables above.
- A `licences.json` at that address, as `licences-build` writes it: `{ packages: [{ name, version, license, source, text, inside? }], texts: { <key>: <text> } }`.

## Do not

- Do not wrap the page in a router for this unit's sake; it needs none.
- Do not hide the licence text behind a login or a script: the page exists so a person can read every licence of what the app ships.
- Do not give `url` an address that needs credentials; the page fetches with `credentials: "omit"`.

## Wrong readings

Kept as the source has them (RuleGhsKeepQuirks); each is for the source app's owner.

1. A failed load, whatever the cause (a 404, a network error, a body that is not JSON), draws the same sentence; the status is not shown.
2. A source address that does not start with `http://` or `https://` (for example `git@host:repo`) is not drawn as a link, and nothing says it was left out.
3. `LICENCES_URL` is read when the module loads, so a `BASE_URL` set after that does not reach the default; pass `url`.
4. In the loading state the page shows "Loading…" and no timeout ends it; a request that never answers leaves it so.
5. `key` of a row is `name@version`; two parts with the same name and version would share a key.

## Where it came from

The GilbApp "Open-source licences" page, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/components/licences/OpenSourceLicencesPage.tsx` (lines 1 to 102) to `src/OpenSourceLicencesPage.tsx`.
- Test: `src/components/licences/OpenSourceLicencesPage.test.tsx` to `src/OpenSourceLicencesPage.test.tsx`.

Copied by script; a diff with comments stripped shows only the named changes.

Named changes to `OpenSourceLicencesPage.tsx`, and only these:

1. **The line says "This app".** `LICENCES_LINE` was "GilbApp uses these open-source parts. Each is used as its makers publish it." It is now "This app uses these open-source parts. Each is used as its makers publish it."
2. **No router.** `import { Link } from "react-router-dom"` and the `<Link to="/" ...>Back to GilbApp</Link>` are gone. `OpenSourceLicencesPage` and `LicencesView` take an optional prop `back?: ReactNode`; `LicencesView` draws `{back}` where the link was, so nothing is drawn when it is absent. The import line gains the type `ReactNode` from `react`.
3. **The address is a prop.** `LICENCES_URL` stays as the source has it, and `OpenSourceLicencesPage` takes an optional `url?: string`, which `useLicences(url = LICENCES_URL)` fetches; the effect's dependency list `[]` becomes `[url]`, so a changed `url` loads again (with the default it is the same single fetch).
4. **Comments.** Two comments that named the source app's script paths now name the `licences-build` unit.

New files: `src/index.ts`, `src/props.test.tsx`, `src/hostAgnostic.test.ts`, `test-setup.ts`, `scripts/check-host-agnostic.mjs`.

## Tests

`npx vitest run`: 24 tests in 3 files, with Vitest 2.1.9, jsdom 25 and `@testing-library/user-event` 14.6.1 (the version the source app locks).

- **Ported:** `OpenSourceLicencesPage.test.tsx` 5. Changes in the ported test, and only these: no `MemoryRouter` around the page (it needs none); the `LICENCES_LINE` expectation reads "This app uses these open-source parts. ..."; `calls[0]?.[0]` for this unit's stricter `tsconfig.json`; the setup the app has for every test (`jest-dom` matchers and cleanup after each test) is `test-setup.ts` here.
- **Left out:** the sixth test of the source file, "the page is its own chunk" (it reads the app's `App.tsx` for a `lazy(() => import(...))` line), because it tests the app's routing, not the page.
- **Added** (`props.test.tsx` 8, `hostAgnostic.test.ts` 11): `back` is drawn after the list when given, in every state of `LicencesView`, and is absent by default (no link, nothing after the list); `url` is fetched when given and `LICENCES_URL` is the default; a changed `url` loads the new list; the entry's exports; the line holds no app name; the host-agnostic check passes on the shipped source and fails on each planted fault, among them an import of a router.
