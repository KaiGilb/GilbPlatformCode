# file-viewer-example

A one-screen React 19 + Vite app, "File viewer". It lists files and shows the one a person picks, with the `file-viewer` unit's `FileView`. It has two modes: made-up sample files (`dev:fake`, nothing leaves the page) and the files of a real GilbPlatform vault (`dev:live`, through the `file-view-hosts-gilbplatform` unit).

## What it shows

1. Pick a file in the list on the left: `FileView` opens it. Text is drawn in the page, a picture as an image, and markdown, SVG, PDF, Word, Excel and PowerPoint each in a sealed frame (`<iframe sandbox="allow-scripts">`, no same-origin rights).
2. The app wraps `FileView` in `<FileViewHostContext.Provider value={host}>`. The host is the only thing that differs between the two modes: `fakeFileViewHost` (reads `/samples/<name>`, `src/fakeHost.ts`) or `gilbPlatformFileViewHost()` (reads the vault).
3. A refused file shows the unit's own sentence: too large when read (`too-big-when-read.txt`), gone (`gone.txt`), no access (`locked.txt`), too large as listed (`listed-over-the-limit.bin`, listed at 60 MiB, over `MAX_VIEW_BYTES`, never read), empty body (`empty.txt`).
4. `/licences`: `OpenSourceLicencesPage` from `licences-page`, with a back link. Its data is `dist/licences.json`, written by the build.
5. Sign out (live mode) calls `clearFileBytes()` so no file's bytes stay in memory.

## Run it

```
npm ci
npm run dev:fake        # http://localhost:5283  made-up files from public/samples/
npm run dev:live        # http://localhost:5251/?vault=<name>   a real vault; see "Not yet proven live"
npm test                # 60 tests, jsdom
npm run typecheck
npm run build           # tsc, then vite build --mode fake (runs the licence check)
npm run build:live      # tsc, then vite build --mode live into dist-live/
npm run samples         # writes public/samples/ again (script: scripts/make-samples.mjs)
npm run check:host-agnostic
npm run browser-proof -- <out-dir> [url-base]   # needs dev:fake running; see Proof
npm run seal-proof -- <playwright-folder> <out.md>   # real browsers; see Seal proof
```

What a person types in live mode: an email address, then the code that arrives by email. Nothing else. After sign-in the app lists the vaults the person can read; `?vault=<short name>` picks one, otherwise a link per vault is shown. The list of files is `lws-vault-sets` `listVaultFilesPage(vaultId, offset)`, 50 to 200 files a page; "Show more files" asks for the next page. A listing row with no name, media type or size shows an empty name, an empty media type and 0 bytes, and `FileView` then goes by the file's own bytes.

### Ports

- `dev:fake` is 5283: the next number of web block 3 (5280 to 5299) that the port map lists free. No other app here uses it. The vault port map has no row for it yet: the dispatcher records it.
- `dev:live` is 5251, as `pictures-example` does. 5251 is the canonical port of another app in the map (MyNetBase), and `pictures-example` itself uses 5301 and 5251, neither of which is in the map. Production's sign-in admits `http://localhost:5251`: proven 2026-12-14 (signed in as a test user, all eight sample kinds opened from his vault).
- Both use `strictPort`, so a busy port stops the server and does not move it.

## Where the files come from

| Part | Unit |
|---|---|
| The viewer | `file-viewer` 0.1.0 (and its frames: `markdown-frame`, `svg-frame`, `pdf-frame`, `word-frame`, `excel-frame`, `powerpoint-frame`, built into the page by `fileview-frames-plugin`) |
| Read, save and word a file from a GilbPlatform vault | `file-view-hosts-gilbplatform` 0.1.0 |
| List a vault's files | `lws-vault-sets` `listVaultFilesPage` |
| Sign in | `signin`, `lws-session-bridge` (`configureLiveApp`) |
| Choose a vault | `vault-list` (`canReadVault`) |
| Licence page and check | `licences-build` (`licencesPlugin`, `noteBrowserFiles`), `licences-page` |

`src/setup.ts` is the only file that names a host (`https://gilb.com`, `https://id.gilb.com`). `scripts/check-host-agnostic.mjs` fails if another file does.

## Build settings that are not obvious

- `vite.config.ts` sets `optimizeDeps.exclude` to every `@kaigilb/gilbplatformcode-*` unit in `package.json`. Without it the Vite 8 dependency optimizer stops the dev server: "Could not load .../sealed-frame/src/frame/frameTheme.js?raw" (the optimizer cannot load a `?raw` import). The units are served as source. `test/viteConfig.test.ts` pins this.
- `vite.config.ts` gives both `oxc.jsx` (Vite 8) and `esbuild.jsx` (vitest 2 carries its own Vite 5) the automatic runtime, because the units sit as source under `node_modules`, where `tsconfig.json` does not reach. Without `esbuild` the tests fail with "React is not defined". `test/viteConfig.test.ts` pins both.
- `styles/app.css` is Tailwind v4 with `@source` lines for the units' `src`, so the units' class names get a rule.
- `vendor/fonts/liberation-2.1.5/` (four TTFs and the licence) and `src/fileview-frames/notices/resvg-MPL-2.0.txt` are files the frame plugins and the licence check need next to the app. They are copies of the fixtures in `units/licences-build/test/fixtures`.
- The licence check ran on the fake-mode build: "licences: 79 packages -> licences.json", no unaccounted shipped file, and `ownGenerated` was not widened.

## Sample files

Made by `scripts/make-samples.mjs`, byte for byte the same each run (fixed zip times), from text written in the script. None is a real person's file.

| File | Bytes | How |
|---|---|---|
| hello.txt | 110 | plain text |
| notes.md | 367 | markdown: front matter, headings, a table, a link to `https://example.test/page` |
| shapes.svg | 464 | a circle, a rounded square, a line, a title |
| photo.png | 3739 | 240 x 150 truecolour PNG written by hand (CRC table, `zlibSync`) |
| report.pdf | 607 | hand-built PDF, one page, one line of text, cross-reference offsets counted by the script |
| letter.docx | 1032 | a minimal WordprocessingML package (`zipSync`) |
| budget.xlsx | 2023 | one sheet "Budget" with 10, 20, 30, a styles part (the reader refuses a workbook with none) |
| slides.pptx | 4410 | one slide titled "A made-up slide title", with layout, master and theme |

## Proof (what was run)

- `npm test`: 60 tests in 6 files: the live start-up (`LiveRoot`), the app over every sample and every refused state, the fake host, the samples (each is the type it says), the Vite settings, and the host-name rule. A mutant that removes the `FileViewHostContext.Provider` makes the App tests fail with `file-viewer: wrap the app in <FileViewHostContext.Provider value={host}>`.
- `npm run typecheck`, `npm run build`, `npm run check:host-agnostic`: exit 0.
- `node scripts/browser-proof.mjs <out-dir>` against `dev:fake`: headless Chrome (the `browser-proof` unit; this repository has no Playwright) opens each of the 8 samples. Text must hold its words, the picture must have drawn (`naturalWidth > 0`), a frame must have `sandbox="allow-scripts"` and a real size, and the view must show no refusal sentence. A screenshot is kept per file. Chrome is started with every host but localhost refused, and the proof asserts that no resource outside the base address was loaded and that the page logged no error. The inside of a sealed frame cannot be read from the page, so the proof of what a frame drew is the screenshot, read by a person.

## Seal proof

`npm run seal-proof` proves in real browsers that a sealed viewer frame reaches nothing. It runs hostile viewer code (rows r1 to r13, plus the hostile Markdown note rows) inside the library's own `SealedFrame` and `FileView`, on a probe page that holds a cookie, a localStorage key, a sessionStorage key and a global. It counts every HTTP request, TCP connection and UDP packet that reaches a collector on 127.0.0.1, and every request the app's own server gets for a `__hostile` address. Each attempt is one row, PASS or FAIL. A FAIL is a finding, except the ones listed under "Known residuals" in `units/sealed-frame/README.md`.

```
npm run seal-proof -- <playwright-folder> <out.md> [--browsers=chromium,firefox,webkit,chromium-shell] [--rows=r1,r3,md] [--cap-mb=2048]
```

- `<playwright-folder>` is any folder that holds `node_modules/playwright`. This app does not depend on Playwright, so `npm ci` here downloads no browser.
- The four browsers (the default) are Chromium (new headless mode), Firefox, WebKit and Playwright's Chromium headless shell. They must already be installed (`npx playwright install` for the Playwright version in that folder); the proof does not install them. Playwright finds them by revision, so use a Playwright version whose browser revisions are the ones installed.
- `<out.md>` gets the result table: one section per browser, the totals, and the FAIL rows. A full run takes several minutes; row 12 (memory) uses up to `--cap-mb` of memory.
- The files: `scripts/seal-proof/` (the proof, its helpers, and the Vite config that runs this app's own `vite.config.ts` with HMR off and a log of `__hostile` requests) and `dev/` (the probe page and the hostile viewer code). Nothing in `src/` imports `dev/`, and the build does not reach it.

## Not yet proven live

Everything below was written but not run against a real vault or a real sign-in. The dates are for the dispatcher to fill in.

The live sign-in is now restored on page load (`ready` from `configureLiveApp`), so choosing a vault keeps the person signed in. Not yet run live.

The Licences link works in live mode too: `/licences` shows the licences page with no sign-in. Under `dev:live` the dev server makes `licences.json` from `package.json`'s dependencies; after `build:live` the file is written to `dist-live/`.

- sign-in at `https://id.gilb.com` (`SignInCard` wired through a `SignInAuth` made by hand), and whether the sign-in admits `http://localhost:5251`: not run;
- the vault list after sign-in and the `?vault=` choice (`canReadVault`): not run;
- the file list of a real vault (`listVaultFilesPage`, the "Show more files" paging, rows with no name, media type or size): not run;
- opening each of the 8 kinds from a real vault (text, markdown, SVG, picture, PDF, Word, Excel, PowerPoint): only the made-up samples were drawn;
- the download button (`downloadFileToDisk`, a real file saved by the browser): not run;
- a file refused as too large when read, and a file listed over the limit: only the fake host's versions were run;
- a gone file (404 with and without an entity address) and a locked file (403) on a real vault: only the fake host's versions were run;
- the two read legs against a real vault host (the entity address, then the file route) and the DPoP or bearer header sent to it: only a mocked bridge was run;
- sign out clearing the bytes, on a real session: not run.
