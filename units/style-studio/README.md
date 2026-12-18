Needs: style-runtime

# style-studio

App Style Studio: choose the app's colours, fonts, buttons, windows and logo before building, and save them to the app's resource vault.

## What this is

`<StyleStudio />` is a React screen for choosing the app's colours, fonts, buttons, windows and logo before building, and `saveStyle` writes the result to the app's resource vault.

A developer tool. Not loaded by the app at runtime; the app takes style-runtime. You take it once, in a Studio page of your own, to make the app's style sheet. It gives you:

- `<StyleStudio />`, a React screen with tabs Palettes, One colour, From website, Fonts, Buttons, Windows, Logo and Check & export, and a live preview.
- Palettes: "Popping" and "Classic", and 348 palettes after Sanzo Wada (loaded as a separate chunk fetched when the Studio opens). Pick one, or give one seed colour, or read the colours from your website. Contrast is always enforced.
- 48 open-licence fonts (latin, weights 400 and 600), fetched only when chosen or scrolled into view. Eight one-click pairings.
- Buttons and windows styles, and a logo (PNG, JPEG, WebP, or SVG that is cleaned and turned into PNG).
- `saveStyle`, which writes the sheet into the app's resource vault as three typed records (palette, brand kit, style sheet) and makes them public-read, so the app can load its style at start without signing in.
- `ThemeToggle` (a light/dark button; it now lives in `style-runtime/react` and is re-exported here), `ActionRow` (a Mac-order button row with spec objects; `ActionRowSlots` is `style-runtime/react`'s slot-based row, which an app should use), the palette catalogues, and, re-exported from `style-runtime` (where they live, so an app that only applies its style never takes the Studio), the vault reader `loadStyleFromVault`, `makeVaultFetchRemote` and `recordsToSheet`.

On From website, "Use these" sets the colours, the radius and the fonts the site uses (Headings, Body, Code; when the site's font is not bundled, the first bundled font of the kind guessed from its name), once "I have the right to use this brand" is ticked. The Fonts tab slots read Headings, Body, Code. (0.4.3)

Check & export judges the accent used as text (links, outline buttons, active tabs) at 4.5:1 on paper, and on surface when it differs, in light and dark. When it fails, one line names the ratio ("Accent as text: 3.0:1, needs 4.5:1") and the button "Make it readable" moves only the accent, as little as needed, through the normal apply path. It is advisory: Save is not switched off by it. (0.4.4)

In the contrast table the accent row reads "Accent on paper (shapes, 3:1)": it judges the accent as a shape at 3:1, apart from the "Accent as text" line at 4.5:1 (0.4.5).

The Studio has a Background selector (left of the Light/Dark button) and a "Many colours" tab. The background is chosen apart from the palette, so a palette changes accent and hues only. In "Many colours" you type every colour and none is changed; the Save tab's contrast check shows any pair that fails. (0.3.0)

A site that refuses the read (the server answers 502 `site_status` 401, 403 or 429, or `site_refused`) shows "This site does not allow its style to be read. Try another site."; `site_unreachable` shows "The site could not be reached." (0.3.1)

## What this is not

- Not what the app loads. The app takes `style-runtime` (`loadStyle`), which has no React, no fonts and no catalogue. Importing the Studio into an app puts the 48 font loaders, the catalogues, DOMPurify and a React screen into its bundle.
- Not the place to keep the app's style. The saved record in the vault, or the `style.tokens.json` file the app ships, is.
- Not a font host. It loads fonts from the `@fontsource` packages.

## How to take it

Package: `@kaigilb/gilbplatformcode-style-studio`. It takes `@kaigilb/gilbplatformcode-style-runtime` with it (a `file:../style-runtime` dependency), so install both as copies. Put this line in your app's own `.npmrc` first:

```
install-links=true
```

In the GilbApp chat, a project folder the chat made already has this line: the bridge writes it when it makes the folder. A coding agent may not write `.npmrc` (Claude Code refuses it as a sensitive file), so when the line is missing it asks you to add it, and until then it passes `--install-links` to every `npm install` and `npm ci`.

Then:

```sh
npm install --install-links <path-to-the-library>/units/style-runtime <path-to-the-library>/units/style-studio
```

Your app brings its own React (peer `^19.0.0`). Install it as a dev dependency; it is not for the production bundle.

## Examples

```tsx
import { StyleStudio } from "@kaigilb/gilbplatformcode-style-studio";

<StyleStudio
  appName="My app"
  vault={{ vaultBase, vaultId, publicGrantee, auth }}   // omit to get onSave(sheet) instead
  savedIds={ids}
  onSaved={(saved) => setIds(saved)}
/>
```

```ts
import { saveStyle } from "@kaigilb/gilbplatformcode-style-studio";

const ids = await saveStyle({ auth }, { vaultBase, vaultId, publicGrantee, sheet, logoPng, existing }); // existing = ids from the last save
```

Then, in the app itself, take `style-runtime` and call `loadStyle` at start. Without a vault, `onSave(sheet)` gives you the sheet as JSON to keep as the app's `style.tokens.json`.

The usual Studio page for an app signed in with the `signin` unit: From website works with the app's session, and Save posts to the dev server:

```tsx
import { StyleStudio, makeExtractFromUrl, makeDevServerSave } from "@kaigilb/gilbplatformcode-style-studio";

// credential = the app's SessionCredential; idOrigin = the identity host the app signs in at (the app's own constant)
const extractFromUrl = makeExtractFromUrl({ baseUrl: idOrigin, credential });

<StyleStudio
  appName="My app"
  onSave={makeDevServerSave()}                                  // POSTs to /__studio/save (your dev middleware writes the files)
  extractFromUrl={signedIn ? extractFromUrl : undefined}        // From website needs the person signed in
/>
```

- `makeExtractFromUrl({ baseUrl, credential })`: `credential` is anything with `authHeaders(method, url)`, such as `SessionCredential`; no import of `signin` is needed. It signs exactly `POST <baseUrl>/base/style/extract`, the route the platform serves (DPoP, signed in, 10 reads a minute, a page's colours and fonts only). `getAuthHeaders` still works; when both are given `credential` wins.
- `splitLogo(sheet)`: `{ sheet, logoPng? }`. The sheet without its logo data URLs (too big for a JSON file) and the primary logo as a PNG data URL.
- `makeDevServerSave({ endpoint?, fetchImpl?, onWarning? })`: the `onSave` that POSTs `splitLogo(sheet)` to the dev server (`/__studio/save`). A non-2xx answer throws `Error(message)`, which the Studio shows in its own "failed" line. The server side that writes `style.tokens.json` and the logo is `styleStudioSave` below (or your own middleware).
- `styleStudioSave({ tokensPath, logoPath?, route?, maxLogoBytes?, maxBodyBytes? })` from `@kaigilb/gilbplatformcode-style-studio/vite` (new, 0.2.3): a Vite plugin, the dev-server half of `makeDevServerSave()`. It serves `POST /__studio/save` and writes the sheet to `tokensPath` and the logo to `logoPath` (paths relative to the project root). It is fenced because it writes to your disk: dev server only (`apply: "serve"`, nothing in a build); both paths must stay inside the project root, checked at start-up with symlinks followed (a path outside stops the server with an error); the request must be `application/json`; the logo is a PNG (`logoPng`, checked by its first bytes) or, when `logoPath` ends `.svg`, an SVG (`logoSvg`, no script in it); the logo is at most 1,000,000 bytes and the whole body 4,000,000 (both options); every check runs before the first write, so a refused save leaves nothing behind. Answers `{ ok: true, files }`, or `{ ok: false, message }` with 400, 405, 413, 415 or 500.

Setup, in the app's `vite.config.ts`:

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { styleStudioSave } from "@kaigilb/gilbplatformcode-style-studio/vite";

export default defineConfig({
  plugins: [react(), styleStudioSave({ tokensPath: "saved/style.tokens.json", logoPath: "saved/logo.png" })],
});
```

## Lay the Studio out yourself (useStyleStudio)

`<StyleStudio />` is one block. A host that wants its own layout (a menu on the left, the controls in a column, the preview on the right, Save in its footer) uses the hook:

```tsx
import { useStyleStudio, STUDIO_GROUPS } from "@kaigilb/gilbplatformcode-style-studio";

function MyStudio() {
  const s = useStyleStudio({ initial, onChange: saveDraft, onSave });
  return (
    <div style={{ display: "grid", gridTemplateColumns: "220px 360px 1fr" }}>
      <nav>
        {STUDIO_GROUPS.map((g) => (
          <div key={g.id}><h4>{g.label}</h4>
            {s.sections.filter((x) => x.group === g.id).map((x) => (
              <button key={x.id} aria-current={s.section === x.id} onClick={() => s.select(x.id)}>{x.label} {x.count ?? ""}<small>{x.help}</small></button>
            ))}
          </div>
        ))}
      </nav>
      <div>{s.panel}</div>
      <div>{s.preview}</div>
      <footer title={s.whyNoSave ?? ""}><button disabled={!s.canSave} onClick={s.save}>Save</button> {s.whyNoSave}</footer>
    </div>
  );
}
```

`panel` and `preview` are scoped in `.gs-studio.gs-studio--embedded` (no outer box). The "Check & export" panel has no Save button, because the host shows its own. `onChange(sheet)` is called after every accepted change, never with an invalid sheet. `select("website")` does nothing unless `extractFromUrl` is given.

Theme variables for the chrome (set them on any ancestor; the Preview keeps its own look): `--gs-ink`, `--gs-ink-soft`, `--gs-line`, `--gs-line-strong`, `--gs-surface`, `--gs-surface-2`, `--gs-bg`, `--gs-accent`, `--gs-accent-soft`, `--gs-radius`, `--gs-font`.

## What the host must supply

- **`publicGrantee`** (a string, required). The address of the vault's "public" grantee: the principal that every public-read grant goes to. It is a required field of `saveStyle`'s options and of the `vault` prop. On GilbPlatform it is `https://veda.gilb.com/base/t/PublicGrantee`. The unit holds no such address itself.
- **`vaultBase`, `vaultId`.** Where the app's resource vault is.
- **`auth(method, url)`**, returning the headers (DPoP) for that exact request. Auth is injected; the unit never reads a key.
- Optional: `fetch`, `toFetchUrl`, `toEntityUri` for a host whose addresses differ from the vault's; `extractFromUrl` (from `makeExtractFromUrl({ baseUrl, credential })`) for the From website tab. The platform serves the page reader at `POST /base/style/extract` on the identity host, so no server of yours is needed; the person must be signed in.
- React `^19.0.0`.
- A bundler that compiles TSX. Verified from the npm registry on 2026-11-15: `@vitejs/plugin-react` 4.7.0 accepts Vite `^4.2 || ^5 || ^6 || ^7`, 5.2.0 accepts Vite 4 to 8, and 6.3.0 (the `latest` tag that day) accepts only Vite `^8.0.0` (its other peers are optional). Take Vite 5.4 with `@vitejs/plugin-react` `^4.7.0` (Vite `^5.4` is what the code bank's own units use; the PictureRecords run's Studio used Vite `^5.4.21` with plugin-react `^4.7.0`), or Vite 8 with plugin-react 6. An unpinned `@vitejs/plugin-react` takes 6, whose peer range excludes Vite 5. Vite 8 needs Node `^20.19 || >=22.12`.
- Wire contract (measured on GilbPlatform): create `POST {vaultBase}/lws/vault/{vaultId}/c`; replace `PUT {entityUri}` with `if-match`; public read `POST {origin}/base/authz/grant-direct`; logo `PUT .../files?name=logo.png`. A stale `etag` (412 or 428) is a `StaleEtagError`. Any failed step throws `StyleSaveError{step, status, message}` with the ids written so far in `.ids`; grants run only after every write succeeded.

## Do not

- Do not import this unit in the app's runtime code. It is a developer tool; the app takes `style-runtime`.
- Do not hard-code `publicGrantee` into a copy of the source. Pass it.
- Do not build CSS from a sheet that did not pass `validateStyleSheet`.
- Do not store an SVG logo as is. The Studio turns it into a PNG; SVG is never stored.
- Do not edit `src/catalogue/wada.generated.ts` or `src/studio/fonts.generated.ts` by hand. Run `npm run build:wada` or `npm run build:fonts`.

## Wrong readings

- "Public read" does not make the vault public. Only the three style records and the logo files are granted.
- `ok`, `warn`, `bad` and `onAccent` are not stored in the vault. They are rebuilt on load from the stored colours, so they always meet the contrast rules. The dark override and the sheet name are not stored either.
- Wada is not a list of ready-made themes with a fixed paper and ink. A palette's own paper and ink are used, then contrast is enforced, so a colour can change slightly.
- Saving without a `vault` prop is not a failure. It calls `onSave(sheet)`.

## Where it came from

The private package `gilb-style` (KaiGilb/gilb-style), commit `234a8fcd8bdf9022a81883ca9e5026327f64d10c`: `src/studio/`, `src/catalogue/`, `src/save/`, `src/ActionRow.tsx`, `src/ThemeToggle.tsx`, `scripts/build-wada.mjs`, `scripts/build-fonts.mjs`, `vendor/wada/colors.json`, with their tests. The colour and sheet engine it used from the same package is now the separate unit `style-runtime`; its imports became `@kaigilb/gilbplatformcode-style-runtime`. The source's `PUBLIC_GRANTEE` constant is gone: the address is the `publicGrantee` option. The Wada data is after Sanzo Wada, *A Dictionary of Color Combinations* (1933-34), from mattdesl/dictionary-of-colour-combinations (MIT). Licences: `LICENSE.md` (the Wada data) and `THIRD-PARTY-NOTICES.md` (fonts OFL-1.1, culori MIT, DOMPurify used under Apache-2.0, Tailwind MIT, Open Color MIT).
