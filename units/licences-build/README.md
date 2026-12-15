Needs: fileview-frames-plugin

# licences-build

## What this is

A Vite plugin that lists every open-source package and bundled part that reaches the browser with its licence text, fails the build on a licence outside the allow-list or on a shipped file no row accounts for, and writes licences.json — with rows for the parts the file viewer ships (pdf.js decoders and cmaps, Office parser crates and Unicode tables, LibreOffice shapes, resvg).

It runs in Node, as part of the build. A consumer of the file viewer ships third-party code with licence duties: resvg's wasm (MPL-2.0, and modified), pdf.js's wasm decoders and cmaps, the Rust crates and Unicode tables inside `@silurus/ooxml`, the LibreOffice shape data, the Liberation fonts. The plugin meets those duties in the build, so a part cannot ship without its licence:

- **It lists.** At the end of a production build it reads the module ids of every output chunk, adds the ones the frames plugin noted (the viewers are built apart from the host's bundle, and the frames plugin copies files that no chunk names), and lists each npm package among them with its version, licence, source address and the text of its LICENSE and NOTICE files. Parts that are not an npm package of their own are added by hand (`vendoredEntries`): resvg, Liberation Sans, the Foxit fonts, and the rows of `BUNDLED` (the decoders and cmaps inside `pdfjs-dist`, the crates, Unicode tables and shapes inside `@silurus/ooxml`). Every text is read from `node_modules` at build time; none is copied into this unit.
- **It checks the licence (`checkLicences`).** The build fails, naming the package, when a licence is outside `ALLOWED` (an `A OR B` passes when one side is allowed, `A AND B` needs both). `MPL-2.0` is allowed for `MPL_ONLY` only: `@resvg/resvg-wasm` and the LibreOffice preset shapes.
- **It checks the files (`checkShippedFiles`).** After the files are written, every non-code file in `dist/` must be accounted for: made from a file of a listed npm package, named by a row's `covers`, one of `OWN_GENERATED`, or a file of the host's own `public/` folder. The build fails with one line per file that is not.
- **It writes `licences.json`** at the root of `dist/` (a fixed name, not hashed, so no chunk holds its address): `{ packages, texts }`, each text kept once and pointed at by a short hash. In dev the same file is served from `package.json`'s `dependencies`.

## What this is not

- Not the page. The page that shows `licences.json` is `licences-page`.
- Not the frames plugin. It does not build viewers or copy their files; it takes the list of files the frames plugin tells it (`onBrowserFiles`).
- Not a legal opinion. `ALLOWED`, `MPL_ONLY` and the rows of `BUNDLED` are the source app's decisions (each is dated, with the owner's name where the owner decided); a host that wants another list changes the unit.
- Not a Vite 5, 6 or 7 plugin. It is built for Vite 8 as `fileview-frames-plugin` is.

## How to take it

Package: `@kaigilb/gilbplatformcode-licences-build`. Run `node scripts/peers.mjs units/licences-build` in the library; it prints the full install line:

```
npm install --install-links vite@^8.1.1 <path-to-the-library>/units/fileview-frames-plugin <path-to-the-library>/units/licences-build
```

Put `install-links=true` in your `.npmrc`, so the unit is installed as a copy.

**Install the packages the rows read.** The rows name files under `node_modules` by path, so the host app installs them at its own root, at the versions the library tested: `@resvg/resvg-wasm` 2.6.2, `pdfjs-dist` 6.5.438, `@silurus/ooxml` 0.91.2. The unit holds them as devDependencies at those exact versions. A missing one makes the build throw when the plugin reads it.

**The one `vite.config.ts` wiring: the licences plugin together with the frames plugin.**

```ts
import { defineConfig } from "vite";
import { fileviewFrames } from "@kaigilb/gilbplatformcode-fileview-frames-plugin";
import { licencesPlugin, noteBrowserFiles } from "@kaigilb/gilbplatformcode-licences-build";

export default defineConfig({
  plugins: [
    fileviewFrames({ onBrowserFiles: noteBrowserFiles /* , entries, workers, fontsDir … */ }),
    licencesPlugin(),
  ],
});
```

`noteBrowserFiles` is the one callback the frames plugin calls (`onBrowserFiles`): with the module ids of each viewer's production chunk, and with the copied files and lazy folders of each viewer. Without it the list lacks the viewers' own packages and the files the frames plugin copies, and `checkShippedFiles` fails the build on the decoders and fonts. `licencesPlugin()` reads what was noted when the bundle is generated, after the frames plugin's build step has run.

**The host's own packages.** A package that is private and has no licence field is not third party. By default the plugin treats the library's own units (`@kaigilb/gilbplatformcode-*`) so. A host that installs other packages of its own names them:

```ts
licencesPlugin({ firstParty: /^(@acme\/|acme-)/ })
```

**The host's own build files.** A non-code file your build writes that is not from `public/` needs a name, or the build fails on it: `licencesPlugin({ ownGenerated: [/^build-info\.json$/] })`. The patterns are added to the plugin's own list.

**The page.** `licences-page` fetches `<base>licences.json`.

**Files the plugin expects under the Vite root** (see "What the host must supply").

## Examples

Options (all optional; `licencesPlugin()` has the library's default):

| Option | Type and default | What it does |
| --- | --- | --- |
| `firstParty` | `RegExp`, `/^@kaigilb\/gilbplatformcode-/` | A package whose name matches is the host's own and is left off the list (and so off the licence check). |
| `ownGenerated` | `RegExp[]`, `[]` | Patterns, on the path from `dist/`, of non-code files the host's build makes. Added to `OWN_GENERATED`, never replacing it. |

Exports of the unit's entry: `licencesPlugin(options?)`, `noteBrowserFiles(ids)`. Further, under their own paths: `./plugin` (`LICENCES_FILE`, `vendoredEntries`, `checkShippedFiles`, `browserPackages`), `./collect` (`ALLOWED`, `MPL_ONLY`, `FIRST_PARTY`, `collectPackages`, `checkLicences`, `licencesJson`, `licenceAllowed`, `readPackage`, `packageDirOf`, `noteBrowserFiles`, `notedFiles`), `./bundled` (`BUNDLED`, `OWN_GENERATED`, `sectionOf`, `uncoveredFiles`).

Changed signatures against the source (each new parameter is last, with the default of the library; a call as the source made it is unchanged):

| Function | Source | This unit |
| --- | --- | --- |
| `licencesPlugin` | `licencesPlugin()` | `licencesPlugin(options = {})` |
| `collectPackages` | `(ids, root, vendored = [])` | `(ids, root, vendored = [], firstParty = FIRST_PARTY)` |
| `browserPackages` | `(root, bundleIds)` | `(root, bundleIds, firstParty = FIRST_PARTY)` |
| `checkShippedFiles` | `({ root, outDir, list, originals })` | `({ root, outDir, list, originals, ownGenerated = [] })` |
| `uncoveredFiles` | `({ files, originals, packageNames, rows, root, packageOf })` | `({ files, originals, packageNames, rows, root, packageOf, ownGenerated = [] })` |

`FIRST_PARTY` was a private constant of `licences-collect.mjs`; it is exported now, with a shorter default (see "Where it came from"). `emitLicences` and `serveLicences` (not exported) read `firstParty` from the plugin's `env` object, and `writeBundle` reads `ownGenerated` from it. Every other function reads no `FIRST_PARTY`, so none else changed.

The plugin's `BUNDLED` rows' `covers` patterns name the frames plugin's output files (`assets/fileview-pdf-jbig2-<hash>.wasm`, `assets/fileview-pdf-<name>.bcmap`, `assets/fileview-word-docx_parser_bg-<hash>.wasm` and the others). They fit a consumer who uses `fileview-frames-plugin`; a consumer who builds those files another way gets a build failure naming each file until a row covers it.

## What the host must supply

- `fileview-frames-plugin`, with its `onBrowserFiles` option set to `noteBrowserFiles` (the one wiring above). The unit imports `modificationNotice` from the frames plugin's package (the text of the resvg modification the licence page shows), so the frames plugin is a peer.
- Under the Vite root: `src/fileview-frames/notices/resvg-MPL-2.0.txt` (the MPL-2.0 text; resvg's row and the LibreOffice row both read it) and `vendor/fonts/liberation-2.1.5/LICENSE` (the Liberation Sans licence). They are the same two files the frames plugin reads.
- In `node_modules`: `@resvg/resvg-wasm`, `pdfjs-dist` and `@silurus/ooxml` (versions above), and every package the build bundles.
- Optionally `firstParty`, the regular expression for the host's own private packages.
- Optionally `ownGenerated`: patterns for the non-code files the host's own build writes (a manifest another plugin makes). A file of `public/` needs none. The plugin accepts without a row its own list (`OWN_GENERATED`: the frames plugin's notices and lazy lists, `version.json`, `licences.json`, `manifest.webmanifest`).

## Do not

- Do not add a licence to `ALLOWED`, or a package to `MPL_ONLY`, to make a build pass. Each entry is the owner's decision with a date; the unit's tests pin which licences are accepted and which refused.
- Do not drop the check that fails the build. A part that ships without its licence row is the fault the plugin exists to stop.
- Do not install two copies of the unit: `noteBrowserFiles` fills one registry in `licences-collect.mjs`, which the plugin reads. The `onBrowserFiles` callback and `licencesPlugin` must come from the same installed copy, or the plugin lists nothing the frames plugin noted.
- Do not copy the licence texts into your repository; they are read from `node_modules` at build time.
- Do not remove `assets/fileview-*-LICENSE.txt` from the build; the frames plugin writes it, and `OWN_GENERATED` accepts it.

## Wrong readings

Kept as the source has them (RuleGhsKeepQuirks); each is for the source app's owner.

1. The paths `src/fileview-frames/notices/resvg-MPL-2.0.txt` and `vendor/fonts/liberation-2.1.5/LICENSE` are fixed, whatever the frames plugin's `framesDir` and `fontsDir` options are. A host that does not use the SVG viewer still needs both files: `vendoredEntries` reads them on every build, and the build throws when they are missing.
2. `vendoredEntries` reads `@resvg/resvg-wasm` and `pdfjs-dist` (and `BUNDLED` reads `@silurus/ooxml`) on every build, even when the host ships no viewer that uses them.
3. The resvg row's text begins "CHANGED BY GILBAPP": the notice comes from the frames plugin's `modificationNotice()`, which names the source app (its own README lists this).
4. The licence check reads `license`, `license.type` or `licenses[].type`; a package whose licence is only in a file (`SEE LICENSE IN ...`) fails the build.
5. In dev (`vite`, not `vite build`) the list is made from `package.json`'s `dependencies` only, not from what the page imports.
6. Under vitest (`process.env.VITEST` set) the plugin emits nothing and checks nothing.
7. `noteBrowserFiles` fills a registry that is never emptied in the process; a watch build run again in the same process keeps the files of the earlier build.
8. A `firstParty` regular expression with the `g` or `y` flag is stateful in `RegExp.prototype.test`, so some names would be skipped; the default has no flag. Pass one without.

## Where it came from

The GilbApp file viewer's licence build, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `scripts/vite-plugin-licences.mjs` (lines 1 to 121) to `src/vite-plugin-licences.mjs`.
- `scripts/licences-collect.mjs` (1 to 105) to `src/licences-collect.mjs`.
- `scripts/licences-bundled.mjs` (1 to 126) to `src/licences-bundled.mjs`.
- Tests: `scripts/licences-collect.test.mjs`, `scripts/vite-plugin-licences.test.mjs`, to `src/`.

Copied by script; a diff with comments stripped shows only the named changes.

Named changes to the three source files, and only these:

1. **The frames plugin as a package.** `import { modificationNotice } from "./resvg-memory-cap.mjs"` (vite-plugin-licences.mjs line 8) becomes an import from `@kaigilb/gilbplatformcode-fileview-frames-plugin`. The three files import each other relatively, as the source did.
2. **The host's own packages are an option.** `licences-collect.mjs` line 18, `FIRST_PARTY = /^(@kaigilb\/gilbplatformcode-|gilb-(stakeholders|stakeholders-ui|signin|photo)$)/`, named the source app's own packages. It becomes `export const FIRST_PARTY = /^@kaigilb\/gilbplatformcode-/` (the library's own units, not the host's), read through the new last parameter `firstParty` of `collectPackages`, passed on by `browserPackages` and, through the plugin's `env` object, by the dev server's list and the build's `emitLicences`; the plugin takes it as `licencesPlugin(options = {})`. With `licencesPlugin({ firstParty: /^(@kaigilb\/gilbplatformcode-|gilb-(stakeholders|stakeholders-ui|signin|photo)$)/ })` the behaviour is exactly the app's; a test pins it, in a real build too.
3. **Comments.** Batch and round tags (B19, QA round 5, B20 Part 2) are taken out of comments, and "the app's" becomes "the host's" in four of them. The dates and the owner's decisions in the comments of `ALLOWED` and `MPL_ONLY` (Kai, 2026-12-12 and 2026-12-13) stay. `ALLOWED`, `MPL_ONLY` and `BUNDLED` (rows, evidence, covers patterns) are as the source has them.

4. **`ownGenerated` (named change 8).** `OWN_GENERATED` (licences-bundled.mjs lines 100 to 108) held `/^dist-manifest\.json$/` and `/^claude-code-bridge\.json$/`, files of the source app's own build. They leave the default; it keeps `assets/fileview-*-LICENSE.txt`, `assets/fileview-*-lazy-<hash>.json`, `^(?:version|licences)\.json$` and `^manifest\.webmanifest$`, in that order. `licencesPlugin({ ownGenerated })` (an array of RegExp, default `[]`) is added to `OWN_GENERATED`, never replacing it, through the new last property `ownGenerated = []` of the arguments of `uncoveredFiles` and `checkShippedFiles` and the plugin's `env`. The source app's call is `licencesPlugin({ firstParty: <its regex>, ownGenerated: [/^dist-manifest\.json$/, /^claude-code-bridge\.json$/] })`; a test pins it. The `checkShippedFiles` error line ends "Add the npm package it comes from to the build, or name it in the plugin's `ownGenerated` option if your build makes it." (it named `scripts/licences-bundled.mjs`).

New files: `src/index.mjs`, `src/index.d.mts`, `src/vite-plugin-licences.d.mts`, `src/licences-collect.d.mts`, `src/licences-bundled.d.mts` (types only; the source has none), `src/options.test.mjs`, `src/types.test.ts`, `src/hostAgnostic.test.ts`, `test/appRoot.mjs`, `test/buildApp.mjs`, `.npmrc` (`install-links=true`, as `markdown-frame` has it, for the `file:` dependency), `test/fixtures/` (the MPL-2.0 text, the Liberation Sans OFL licence and four faces for the wiring test, a made-up viewer entry), `scripts/check-host-agnostic.mjs`.

## Tests

`npx vitest run`: 56 tests in 5 files, with Vitest 2.1.9 and Vite 8.1.4.

- **Ported** (the app's two test files): `licences-collect.test.mjs` 19, `vite-plugin-licences.test.mjs` 4. The expectations are the app's. They read the app's own root, its `package.json`, `node_modules` and its built `dist/`; here a made-up app folder is made per test file (`test/appRoot.mjs`): the MPL text and the Liberation licence from `test/fixtures/`, links to the real `@resvg/resvg-wasm`, `pdfjs-dist` and `@silurus/ooxml`, a made-up package named `react` (MIT) that its one script imports, a `public/favicon.ico`, and a real Vite build of it in its own process (`test/buildApp.mjs`) that makes the `dist/` the two dist tests read (the source skipped them when the app was not built). Changes in the ported tests, and only these: the made-up app folder in place of the app's root; the plugin's `./resvg-memory-cap.mjs` and `./vite-plugin-fileview-frames.mjs` imported from the frames plugin's package; `scripts/licences-collect.mjs` read as `src/licences-collect.mjs`; the one `collectPackages` call whose expectation leaves `gilb-stakeholders` out passes the app's regular expression as `firstParty`; batch tags taken out of the test names; the dev-server test and the dist tests use the made-up folder.
- **Added** (`options.test.mjs` 23, `types.test.ts` 2, `hostAgnostic.test.ts` 8): `ownGenerated` (the default list pinned; without the option `claude-code-bridge.json` and `dist-manifest.json` fail; the app's two patterns restore the app's behaviour; a consumer pattern passes its file; the plugin's own files pass; the option reaches the build check); the allow-lists `ALLOWED` and `MPL_ONLY` pinned and the copyleft ids near them refused; `firstParty` default and the app's regex, unit by unit, in the dev server's list and in real builds (a host's own package with no licence fails with the default and passes with the app's regex); a licence outside the list and a shipped file no row accounts for fail a real build; `noteBrowserFiles` is exported with the signature the frames plugin calls (one list of strings); the frames plugin's production build, with `onBrowserFiles: noteBrowserFiles`, hands over files and the list then holds resvg and Liberation Sans; the plugin is assignable to Vite's `Plugin`; the host-agnostic check passes on the shipped source and fails on each planted fault.
- **Left out:** none of the two files.
