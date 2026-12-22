# Speed Lab

Speed Lab measures the speed of GilbPlatform and its apps with the same tool, so a run that gets slower is seen at once. It is also the worked example of an app built from the `units/speed-kit/README.md` alone. It was named `speed-kit-taking-app` until 2026-11-01. It takes speed-kit from this repository and shows a vault's catalogue entries the GilbPlatform-fast way: from memory at once, from the device after a reload, refreshed behind the screen, with nothing of one person left for the next. It grows a test for every kind of speed. Its meter is `units/speed-meter` (taken like any developer would, with `routes`, `answeredRoutes`, `globalKey: "__speedProof"` and an unbounded log), so `window.__speedProof` reads as before plus `writes`.

The app id `speedkittakinglive` and the storage names `speedkittaking-*` keep the old name on purpose, so copies already on a device and saved sign-ins still work.

## Tests

| Id | Was | What it measures | How it runs |
|---|---|---|---|
| SL-001 to SL-007 | B1 to B7 | SL-001 (B1) cold first visit: first row and full list from the network. SL-002 (B2) back from an entry: rows from memory. SL-003 (B3) reload: rows painted from the device before any records answer. SL-004 (B4) sign-out and Ben: nothing of Ann seen. SL-005 (B5) hover warms: pointing at the nav sends the request. SL-006 (B6) tab closed without sign-out: nothing of Ann left. SL-007 (B7) slow disk: a late device copy still paints, labelled `device`. | stand-in: real Chromium + WebKit, fake vault (`npm run proof:browser`) |
| SL-008 | live cold first row | first row and full list on a cold first visit to one named test vault on production, read only (see "Measured live") | live, read only, Kai signs in |
| SL-009 | live writes | Add / Rename / End test entries, each said "done" only after a read-back | live, only with `--allow-write` and Kai's word |
| SL-101 | — | first open: first rows and full list, as the app's own meter reports them | any app: real Chromium and WebKit (`npm run run-app`) |
| SL-102 | — | reload: first rows after a reload, as the app's own meter reports them | any app: real Chromium and WebKit (`npm run run-app`) |

The code and its output still print B1 to B7; this table is the mapping.

Vite + React 19 + TypeScript. It takes the eight speed units and `speed-kit` exactly as `units/speed-kit/README.md` says (`.npmrc` with `install-links=true`, then the README's install line with `<path-to-the-library>` = `../..`). `RUNLOG.md` lists every place that README was wrong or silent.

## Run

```sh
npm ci
npm run dev        # http://localhost:5261 (port 5261 is this app's; strictPort)
npm run typecheck && npm test && npm run build
```

`?latency=<ms>` on the URL sets the stand-in's delay per request (default 600).

## What it shows

- Sign in as Ann (30 entries) or Ben (5), the screens `Entries` and `Entry` (a Rename job), the header, and a speed panel.
- The speed panel and `window.__speedProof` (for a browser run): `requests` (what the stand-in received, by route: `records`, `patch`, `other`), `log`, and `lastPaint = { page, ms, source }`: the milliseconds from the Entries page's mount (first render) to the first effect that saw rows, and where the first rows came from (`memory`, `device` or `network`).

## Stand-in (this batch only)

The stand-in platform is the shared `fake-platform` unit (`src/standin.ts` seeds two people and their entries and signs the client with `fake.authHost`). It is NOT the platform, but it answers the platform's real routes with the platform's real shapes: `GET /lws/vault/<vault>/records` (the walk by `after=`, the `since` pass, `include=body`, `limit`, `offset`), `PATCH /lws/r/<id>` (a merge patch, `If-Match` honoured) and the sign-in family, after a delay (`?latency=`). A request no route has is recorded in `fake.violations` and answered 404. `src/session.ts`'s client and `src/entries.ts`'s loader are the seams to the real platform.

## Unit tests

`test/T1` to `test/T8`: the real units, with only the platform (the shared `fake-platform` unit), IndexedDB (`fake-indexeddb`) and storage faked. T8 checks that the app sends only requests the platform has. `test/helpers.tsx` `boot()` loads the app on a fresh module registry, and `reload()` is a page reload (the device stays, the module state goes).

## Browser proof

```sh
npm run proof:browser   # builds, serves `vite preview` on 5261, runs real Chromium and WebKit; about 4 minutes
```

It uses `playwright-core` 1.61.0 with the browsers already in `~/Library/Caches/ms-playwright/` (chromium 1228, webkit 2311; nothing is downloaded) at desktop (1280x800) and phone (`devices["iPhone 13"]`; in Chromium the phone also gets 400 ms / 1.6 Mbit down / 0.75 Mbit up) and writes a JSON file and a table to `proof-out/` in the app folder (ignored by git; `PROOF_OUT` names another folder); the server log is `~/Library/Logs/speed-lab-proof.log`. It is not part of `npm test` (CI has no browsers).

It proves, in a REAL browser engine with its real IndexedDB, real reloads and a real mouse: the first visit, the return from an entry, the reload painted from the device before any records answer, no trace of Ann after sign-out or after a tab closed without sign-out, and that pointing at the nav sends the request.
It does NOT prove: anything against the real platform (the vault is the in-page stand-in, so the result is "REAL browser, MOCK vault"), a real phone, or the network cost of the vault (the throttling slows only the page load, since the stand-in answers inside the page).
B7 holds the IndexedDB read to show a late device copy still paints. B5 first looks at a hover right after sign-in (the idle warm of sign-in has already started the warmer, so within 30 s the hover sends nothing; recorded in the table), then waits 31 s and checks that the hover sends the request.

The speed table of the latest run (REAL browser, MOCK vault; vault latency 600 ms; Ann has 500 entries, 3 walk pages). `firstRowMs` is the first row; `fullMs` is when the whole list is in (`partial` ended). B1 now shows the first page early (`source` preview, about 2 requests, 1.2 s) while the whole list takes the 5 requests (3.0 s). B7 holds the device read after a reload (0 ms and 600 ms from the sign-in click): the copy that arrives late still paints, and the label says `device`.

| engine | profile | scenario | firstRowMs | fullMs | source | wall ms | records req at row | records answered at row | records req total | rows | pass | failed | notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| chromium | desktop | B1 cold first visit | 1212.8 | 3040.4 | preview | 1220.1 | 3 | 2 | 5 | 500 | pass |  |  |
| chromium | desktop | B2 back from an entry | 2.4 |  | memory | 2.6 |  |  |  | 500 | pass |  |  |
| chromium | desktop | B3 reload, from the device | 9.7 |  | device | 10.4 | 0 | 0 |  | 500 | pass |  |  |
| chromium | desktop | B4 sign-out and Ben |  |  |  |  |  |  |  | 5 | pass |  |  |
| chromium | desktop | B5 hover warms |  |  |  |  | 5 |  | 6 |  | pass |  | hover right after sign-in sent 0 records requests |
| chromium | desktop | B6 tab closed without sign-out |  |  |  |  |  |  |  |  | pass |  |  |
| chromium | desktop | B7 slow disk, held 0 ms | 10.8 |  | device |  |  | 0 |  | 500 | pass |  |  |
| chromium | desktop | B7 slow disk, held 600 ms | 201.3 |  | device |  |  | 0 |  | 500 | pass |  |  |
| chromium | phone | B1 cold first visit | 1214.6 | 3045.5 | preview | 1222.1 | 3 | 2 | 5 | 500 | pass |  |  |
| chromium | phone | B2 back from an entry | 2.4 |  | memory | 2.5 |  |  |  | 500 | pass |  |  |
| chromium | phone | B3 reload, from the device | 14.1 |  | device | 11.8 | 0 | 0 |  | 500 | pass |  |  |
| chromium | phone | B4 sign-out and Ben |  |  |  |  |  |  |  | 5 | pass |  |  |
| chromium | phone | B5 hover warms |  |  |  |  | 5 |  | 6 |  | pass |  | hover right after sign-in sent 0 records requests |
| chromium | phone | B6 tab closed without sign-out |  |  |  |  |  |  |  |  | pass |  |  |
| chromium | phone | B7 slow disk, held 0 ms | 8.2 |  | device |  |  | 0 |  | 500 | pass |  |  |
| chromium | phone | B7 slow disk, held 600 ms | 201.4 |  | device |  |  | 0 |  | 500 | pass |  |  |
| webkit | desktop | B1 cold first visit | 1208 | 3017 | preview | 1213 | 3 | 2 | 5 | 500 | pass |  |  |
| webkit | desktop | B2 back from an entry | 2 |  | memory | 2 |  |  |  | 500 | pass |  |  |
| webkit | desktop | B3 reload, from the device | 11 |  | device | 5 | 0 | 0 |  | 500 | pass |  |  |
| webkit | desktop | B4 sign-out and Ben |  |  |  |  |  |  |  | 5 | pass |  |  |
| webkit | desktop | B5 hover warms |  |  |  |  | 5 |  | 6 |  | pass |  | hover right after sign-in sent 0 records requests |
| webkit | desktop | B6 tab closed without sign-out |  |  |  |  |  |  |  |  | pass |  |  |
| webkit | desktop | B7 slow disk, held 0 ms | 3 |  | device |  |  | 0 |  | 500 | pass |  |  |
| webkit | desktop | B7 slow disk, held 600 ms | 201 |  | device |  |  | 0 |  | 500 | pass |  |  |
| webkit | phone | B1 cold first visit | 1211 | 3037 | preview | 1215 | 3 | 2 | 5 | 500 | pass |  |  |
| webkit | phone | B2 back from an entry | 4 |  | memory | 4 |  |  |  | 500 | pass |  |  |
| webkit | phone | B3 reload, from the device | 11 |  | device | 5 | 0 | 0 |  | 500 | pass |  |  |
| webkit | phone | B4 sign-out and Ben |  |  |  |  |  |  |  | 5 | pass |  |  |
| webkit | phone | B5 hover warms |  |  |  |  | 5 |  | 6 |  | pass |  | hover right after sign-in sent 0 records requests |
| webkit | phone | B6 tab closed without sign-out |  |  |  |  |  |  |  |  | pass |  |  |
| webkit | phone | B7 slow disk, held 0 ms | 13 |  | device |  |  | 0 |  | 500 | pass |  |  |
| webkit | phone | B7 slow disk, held 600 ms | 201 |  | device |  |  | 0 |  | 500 | pass |  |  |

## Result files and compare

Every `npm run proof:browser` run ends by writing one result file per test (SL-001 to SL-007) into `runs/` in the app folder (git ignores it). `SPEED_LAB_RUNS=<dir>` names another folder. Files are never overwritten: a name that exists is an error, and then the proof exits non-zero (its own outputs, `proof-out/results-<ts>.json` and the table, are written first). The live tests (SL-008, SL-009) do not write result files yet.

File name: `<run start UTC as YYYYMMDDTHHMMSSZ>-<first 7 of the commit>[-dirty]-<SL id>.json`, for example `20261101T130501Z-db4a9e9-SL-001.json`. If git cannot be read the commit is `unknown` and `dirty` is `null`.

Body (`schema` `speed-lab.result/1`): `test`, `title`, `primary` (the reading that is compared: `firstRowMs`, or `null` for tests that only pass or fail), `run` (`at`, `commit`, `dirty`, `appVersion`, `tool`), `condition` (`browser` REAL, `vault` MOCK, `base`, `entries`, `latencyMs`; the last two are read from the URL query, `null` if absent), `rows` (one per engine, profile and variant: `pass`, `values`, `failed`, `error`) and `pass` (true only if every row passed). An existing proof file can be converted: `node scripts/results.mjs --from proof-out/results-<ts>.json [--commit <sha>]`.

```sh
npm run compare -- SL-001              # the last 5 runs
npm run compare -- SL-007 --last 8 --runs <dir>
```

`compare` reads every result file of that test, sorts by `run.at`, shows the last N (default 5) as one table per engine/profile/variant, and judges the latest run only:

- `FAIL`: that row did not pass.
- `SLOWER`: the test has a primary reading, the latest reading is more than 1.25 times the median of the earlier shown readings, and it is more than 20 ms above that median. At least 2 earlier readings are needed; with fewer it prints `too few runs to judge` (not a pass).
- `NO READING`: the latest run has no number for the primary reading.
- `MISSING IN LATEST`: a row that earlier runs had is absent from the latest run.

It ends with one summary line. Exit codes: 0 judged and no flags (`<id>: no flags (...)`); 1 any flag (`<id>: <k> flag(s): ...`, plus `; not judged: <k> key(s)` if some keys lacked runs); 2 bad arguments, an unknown id, or no result files found (it prints `no result files for <id> in <dir> (searched <count> files)`, so an empty search is never read as a pass); 3 not judged: no flags, but at least one key had too few runs (`<id>: not judged for <k> key(s) (too few runs: need 2 earlier readings); ...`). Tests that only pass or fail (SL-004 to SL-006) are judged on `pass` alone and are never "not judged".

SL-101 and SL-102 need `--app <name>`. Only files whose `app.name` is that name are read. A result file that has an `app` field is left out of SL-001 to SL-007, so a run of another app never mixes into Speed Lab's own tests. When `--app` is given and nothing matches, the "no result files" line names that app.

## Measure any app (run-app)

`npm run run-app` drives any app in a real browser and writes down what that app's own speed meter says. It does not know the app. It opens the address you give it, does the steps you give it, and records the meter's reading. It runs in Chromium and WebKit, at desktop size and at phone size.

The app has to take `units/speed-meter` (see that unit's README: `npm install <path-to-the-library>/units/speed-meter`) and leave the reading on `window[globalKey]`. The default key is `__speedMeter`. Speed Lab itself uses `__speedProof`. The reading that matters here is `lastPaint`: `{ page, ms, source, fullMs? }`. `source` is `memory`, `device`, `preview` or `network`. `ms` is the first rows. `fullMs`, when the app sets it, is the whole list.

```sh
npm run run-app -- --url <app url> --app <name> [--key <globalKey>] [--page <name>] \
  [--steps "<step>,<step>"] [--reload-steps "<step>,..."] [--engines chromium,webkit] [--profiles desktop,phone] \
  [--storage-state <file.json>] [--commit <sha> | --version-url <url>] [--runs <dir>] [--timeout <ms>] [--settle <ms>]
```

Defaults: `--key __speedMeter`, `--engines chromium,webkit`, `--profiles desktop,phone`, `--timeout 60000`, `--settle 1500`, `--reload-steps` the same list as `--steps`, and the runs folder `runs/` next to the app (`SPEED_LAB_RUNS` names another folder, and so does `--runs`).

`--app` is a short name: a letter or a digit, then up to 39 more letters, digits or hyphens. The result file is named with that name and the app's commit.

`--commit` is the app's commit, written down as you give it. Otherwise `--version-url` is fetched with no credentials and the first string among `revision`, `commit`, `sha` and `gitSha` is kept. If neither is given, the commit is `unknown`. The runner does not invent one.

A step is `click:<data-testid>` (click that element, waiting for it up to the timeout) or `wait:<data-testid>` (wait until it is visible). Separate steps with commas. Any other kind is an error and the runner does not start.

### Signed-in apps

```sh
npm run save-signin -- --url <app> --out ~/Developer/.speed-lab/secrets/<name>.json --page <page>
```

This opens a browser window. You sign in there, then open the page to be measured. It saves once the app's meter reports that page (`window.<key>.lastPaint`, default key `__speedMeter`, the same as `run-app`). The file is a credential: mode 600, never in a repository, never printed (the command shows only how many cookies and origins were stored). Pass it with `--storage-state`. A missing file is an error, and so is a file others can read (`storage state is readable by others: chmod 600 it`).

```sh
npm run forget-signin -- --out <file>
```

`forget-signin` overwrites the file with zeros and deletes it. Run it when you are done.

A session saved in one browser engine may not work in another (`save-signin` defaults to chromium; `--engine webkit` saves a WebKit session), and a session can expire. The runner then fails with "meter found" or "lastPaint present", and the fix is to save again.

Two tests, one page, for each engine and profile:

- **SL-101, first open.** Open the url, run `--steps`, wait until `lastPaint` is set (and its `page` is `--page`, when you gave one), and record it. Then wait for `fullMs`. If `fullMs` never comes, it is recorded as null and that is not a failure.
- **SL-102, reload.** Wait `--settle` milliseconds (so a copy the app writes on its own timer can land), reload the same page, run `--reload-steps`, and record the new `lastPaint` the same way.

The values are `firstRowMs` (`lastPaint.ms`), `fullMs`, `source`, `page`, `requestsTotal` (the requests added up) and `writes` (how many). The checks are generic, the same for every app: the meter is at `window.<key>`, `lastPaint` is present, `source` is one of `memory`, `device`, `preview`, `network`, and `firstRowMs` is a finite number that is at least 0. There is no limit that says "this app is fast enough". The runner records. `npm run compare -- SL-101 --app <name>` is what flags a later run that got slower, by the same 1.25× and 20 ms rule as Speed Lab's own tests. One run is not judged.

The result file (`schema` `speed-lab.result/1`) carries an `app` block (`name`, `url`, `commit`) and `run.tool` `run-app`. The file name is `<YYYYMMDDTHHMMSSZ>-<app name>-<first 7 of the app's commit, or unknown>-<SL-101 or SL-102>.json`. Speed Lab's own proof files have no `app` field, and compare keeps them apart.

```sh
npm run proof:app-self -- --engines chromium --profiles desktop
```

`proof:app-self` is the known answer, on Speed Lab itself. It builds the app, serves `vite preview` on port 5261, and runs the runner at `http://localhost:5261/?entries=500&latency=600` with `--app speed-lab-self`, `--key __speedProof`, `--page entries`, `--steps click:signin-ann` and Speed Lab's own git commit. `--engines` and `--profiles` are passed through; the default is both engines and both profiles. It then checks the rows:

- SL-101: `source` is `preview`, `firstRowMs` is under 2000, and `fullMs` is a number greater than `firstRowMs`. That is the 500-entry walk at 600 ms per request: the first page is early, the whole list comes later.
- SL-102: `source` is `device`. The copy kept on the device is what paints after the reload.

It always stops the server. `SPEED_LAB_RUNS` decides where the result files go, as for the runner. The log is `~/Library/Logs/speed-lab-app-self.log`.

## Time a screen until its pictures are in (run-screen)

`npm run run-screen` times a screen in Chromium until every row on the first screen shows its text and its picture. It does not know the app, and it does not read the app's speed meter. It watches the rows you name.

A row is on the first screen when its box is inside the window. It has its text when that text is not empty. Its picture is the element you name with `--face` (default `img`). That picture is `painted` when it has loaded, `broken` when it failed, `loading` while it is still coming, and `none` when the row has no such element. The screen is done when at least `--min-rows` rows are on the first screen, every one of them has its text, none of them is still loading, and that picture stays unchanged for `--quiet` milliseconds. With `--done-text`, the page's own text has to match too, and that match has to stay. The time written down is the moment it settled, not the end of the quiet wait.

Four ways in. Each one is repeated `--repeat` times (default 5):

- **cold.** A new browser context and an empty cache, the first open. Then the open steps.
- **hard.** Reload with the cache skipped and service workers bypassed, the way a hard refresh does. The site's saved data stays.
- **refresh.** An ordinary reload.
- **return.** Leave with the away steps, wait, then come back with the back steps. The clock starts at the click that comes back.

`cold` uses a new context every time. The other three share one context. It opens the page, runs the open steps, and waits until the screen is done once. That warm-up is not recorded.

```sh
npm run run-screen -- --url <app url> --app <name> --rows <css> --network <label> \
  [--face <css>] [--storage-state <file.json>] [--open-steps "<step>;<step>"] \
  [--away-steps "<step>;..."] [--back-steps "<step>;..."] [--entries cold,hard,refresh,return] \
  [--repeat <n>] [--quiet <ms>] [--min-rows <n>] [--done-text <regexp>] [--timeout <ms>] [--away-wait <ms>] \
  [--profile desktop|phone] [--commit <sha> | --version-url <url>] [--override "<prefix>=<dir>"] \
  [--runs <dir>] [--no-shots] [--headed]
```

`--url`, `--app`, `--rows` and `--network` are required. `--network` is a label for the network this run was taken on, up to 80 characters, such as `home wifi`. It is written on the result. `--app` is the same short name as `run-app`.

`--rows` is a CSS selector for a row. `--face` is a CSS selector for the picture inside a row. `--profile desktop` is 1440×900. `--profile phone` is an iPhone 13. `--commit` and `--version-url` are the same as `run-app`: the app's commit, or `unknown`. `--storage-state` is the same file `save-signin` writes, with the same checks. `--runs` and `SPEED_LAB_RUNS` choose the folder. Otherwise it is `runs/` next to the app.

Defaults: `--face img`, `--entries cold,hard,refresh,return`, `--repeat 5`, `--quiet 4000`, `--min-rows 1`, `--timeout 60000`, `--away-wait 2500`, `--profile desktop`. There is no `--done-text` unless you pass one.

`--done-text` is a JavaScript regular expression, written as its source, with no flags. The screen is not done until that expression matches the text of the page. The match is part of what has to stay still: the quiet window starts again at the frame it first matches. Each run records that time as `doneTextMs` (nothing when the pattern was not set, or never matched). The printed line includes `done-text` and those milliseconds, or `-`. The result stores the source as `settings.doneText`. A source that does not compile exits 2. GilbApp says how many vaults it has read. The line is finished only when the two numbers are the same, which a backreference says: `--done-text "from (\\d+) of \\1 vaults read"` matches `from 24 of 24 vaults read` and does not match `from 16 of 24 vaults read`.

`--override "<url prefix>=<local folder>"` answers the app's own files from a folder on this machine, while the page is still opened at `--url`. The sign-in cookie still belongs to that site. The prefix is an http or https url that ends in `/`. The folder must exist and hold `index.html`. Repeat the flag for up to four folders. While an override is on, the browser is not allowed to register a service worker, so a worker from the live site cannot answer in place of the folder.

A request under the prefix is read from the folder. The query and the hash are dropped. A path that contains `..` is a 400. An empty path, or one that ends in `/`, is `index.html`. If that file is missing and the last part of the path has no dot, a document is `index.html` too (the app's pages). A picture or an API with no dot still goes to the network. A missing file whose name has a dot is a 404, so the live site's script is not mixed in. `index.html` is sent with `Cache-Control: no-cache`. Files under `assets/` are sent with `Cache-Control: public, max-age=31536000, immutable`. Anything else is `no-cache`. Requests outside the prefix are untouched.

Each run counts those answers as `overrideServed`. They stay in the request list with everything else. The result's `settings.overrides` is the prefix and the folder's name, never the path on this machine. At the start it prints `override: <prefix> ← local folder <name>`.

With an override and no `--commit`, the commit is `local`. If you also pass `--version-url` and the folder has a `version.json`, the commit is read from that file, the same fields as `run-app` (`revision`, then `commit`, `sha`, `gitSha`). The url itself is not fetched. It would name the released build, not the folder being measured.

Compare two local builds this way, one of the released code and one with the change. Do not compare a local build against the live site. Those two are not fetched the same way.

```sh
npm run run-screen -- --url https://gilb.com/app/ --app gilb-app --rows "<row css>" --network "home wifi" \
  --override "https://gilb.com/app/=/path/to/dist"
```

Steps are separated by semicolons, because a CSS selector can contain a comma. `click:<data-testid>` and `wait:<data-testid>` are the same as `run-app`. `click-css:<selector>` and `wait-css:<selector>` use a CSS selector. `click-label:<aria-label>` clicks the first visible element with that exact label. `pause:<ms>` waits a whole number of milliseconds. `return` needs both `--away-steps` and `--back-steps`. The first back step has to be a click, because that click is what starts the clock.

Each run writes the done time, the first row with text, the time every row had its text, the last picture to paint, `doneTextMs`, and the first 40 characters of the first row in view when it settled (`firstRowText`). It also writes the requests that started from the run's start until half a second after it was done: the url with the query and the hash removed, the method, the type, the status, the times, and the size. No headers, no cookies, no bodies. A run that hits `--timeout` is kept, with `timedOut` true. The command still exits 0, and it prints a WARNING line. A bad argument exits 2. A crash exits 1.

Unless you pass `--no-shots`, it saves a picture of the window under `shots/`, next to the result.

The result file is `<YYYYMMDDTHHMMSSZ>-<app>-<first 7 of the commit, or unknown>-screen.json`. Its schema is `speed-lab.screen/1`. The `summary` has, for each way in, how many runs produced a time, the median, and the slowest. The file mode is 0644. The storage state is never written into it.

```sh
npm run proof:screen-self
```

`proof:screen-self` is the known answer. It serves a small page on `127.0.0.1` port 5262. Twelve rows arrive after 300 ms. Eleven of them have pictures that take longer and longer (the last one about 860 ms after the rows appear). One row has no picture. Thirty more rows sit below the first screen. A status line reads `loading`, then `all 12 read` 2500 ms after the page starts, and 2000 ms after Go back. It runs `run-screen` on that page with `--app screen-self`, `--repeat 2`, `--quiet 1500`, and cold, hard, refresh, and return. It checks that every run finished, that the first screen's counts land where they should, and that the times land where the delays say they should. It then runs a short second pass, cold and refresh, with `--override` pointed at a folder whose page is the same one with every row prefixed `LOCAL `. The rows must come from that folder, and the cold run must still have waited for the pictures from the server. A third pass, cold and return, once each, passes `--done-text "all \\d+ read"` and the same away and back steps. Those runs must have waited for the status line. It always stops the server. The result goes to a temp folder, or to `SPEED_LAB_RUNS` when that is set.

## Live mode

A second mode of the same app: a real sign-in to GilbPlatform and a real `completeCopy` read of `t:CatalogEntry` in ONE named test vault, and (with `--allow-write`) three writes in that vault. It is chosen at build time (`VITE_PLATFORM=live`); the stand-in mode above is unchanged. Live and stand-in use different device databases (`speedkittaking-live-cache` and `speedkittaking-cache`), so their copies never meet.

```sh
npm run dev:live -- --vault https://<host>/vault [--allow-write]
# a vault not under gilb.com also needs: --id https://<identity host> --platform https://<platform apex>
```

`scripts/dev-live.mjs` refuses without `--vault`, refuses a value that is not `https://<host>/vault`, refuses when port 5251 is taken, sets every `VITE_` variable itself, prints the URL and both origins, and logs to `~/Library/Logs/speed-lab-live.log`. It never starts without you: you sign in yourself.

- **Two origins**, as in records-app (proven live on 2026-10-29). The identity origin (`--id`, default `https://id.gilb.com`) takes every sign-in call and `GET /lws/vaults`. The platform apex (`--platform`, default `https://gilb.com`) is only what the units treat as the platform (`setBaseOrigin`, the system hosts), and no request goes to it: a key-bound call at the apex fails the DPoP check. The vault's own data calls go to the vault's own host. The defaults apply to a vault under `gilb.com`; for any other host both flags are required.
- **Port 5251.** Production admits any localhost port from 1024 to 65535 without cookies; `http://localhost:5197` and `http://localhost:5251` are Gilb's own rigs and get cookies. A full sign-in on another port is not yet measured. Live mode uses 5251 (`strictPort`), the origin records-app's proven live run used.
- **A reload signs you out** on this local check. The DPoP key and the token live in memory only; sign in again with a new code (it arrives by email).
- **The person** on screen is the principal the server returns after sign-in, never the typed email. The page shows the vaults you reach (`complete`, `incompletePeers`) and which field matched the pinned vault (`vaultId`, or the origin of `@id`). If the pinned vault is not reached it says so and loads nothing; with `complete: false` it also offers "Try reading it anyway" (one read, status shown, read only). A 401 shows "Your sign-in has run out; sign in again."

### `--allow-write`: the three writes

Without the flag live mode only reads and none of the buttons exists. With it, every write passes one gate in `src/live/writes.ts` (the flag is on, and the URL's origin is the pinned vault's origin), and each is a background job that says "done" only after a read-back.

- **Rename** (the Entry page): a fresh read of that record, then `PATCH /lws/r/<id>` with `If-Match` and the write key `a:name`, then a read-back. A 412 shows "Someone changed it; look again" and is not retried. An ended record is refused.
- **Add test entries** (10, 50, 200 or 500): `POST /lws/vault/<vault>/c`, each with its own `Idempotency-Key` (`speedkit-proof.<runId>.<n>`), at most 4 in flight, named `speedkit-proof <runId> <n>`. The ids are kept in localStorage under `speedkittaking-live.made.<principal>.<vault>`, and "N made by this app" follows that list.
- **End my test entries**: `DELETE /lws/r/<id>` with `If-Match`, only for ids on that list whose name, read fresh, still starts with `speedkit-proof `. Each is read back.
- **An ended record reads 200, not 404.** The server serves it with `a:entityLifecycleState: "ended"` and no name or body (measured live on 2026-10-29: 207 of 207). The app treats ended and a 404 both as ended.

### Measured live

**2026-10-31, first page early (app 0.5.0, GilbPlatformCode f0eb55f)**

REAL browser (Chrome), production GilbPlatform, vault `testappvaultaccess`. Every visit cold: signed out (device copy wiped, 0 keys confirmed), page reloaded, Kai signed in himself.

| Visit | Entries | First row | From | Full list |
|---|---|---|---|---|
| 1 | 3 | 719 ms | preview | 1225 ms |
| 2 | 503 | 429 ms | preview | 1515 ms |
| 3 | 503 | 457 ms | preview | 1663 ms |

Before the first page early, the same cold first row at 503 entries was 1622 and 1744 ms (the table below).

Writes in the same run: Add 500 in about 25 s, read back 500. End 500 done; a fresh network read shows only the 3 originals.

Finding F5 (fixed in 0.5.1): End reported "Not ended: Something went wrong" after all 500 had ended, because only the list reload at the end failed. Since 0.5.1 a failed reload after a successful write keeps the success message and adds "The list could not be reloaded; press Refresh."

**2026-10-30/31, S2-D2b run**

REAL browser (Chrome), production GilbPlatform, vault `testappvaultaccess`, 503 entries, 2026-10-30/31, Kai signing in himself (S2-D2b run). Not a lab: one run.

| Step | Result |
|---|---|
| Add 500 (read back 500) | 26.5 s |
| Rename (If-Match, read back) | 2.5 s |
| End 500 (each read back ended); the 3 original entries untouched | done |
| Cold first visit (first row, from the network) | 1622 and 1744 ms |
| First row from memory | 14.2 ms |
| First row from the device (after a reload) | 58.8 ms |
| Sign-out | the live database held 0 keys |

With the 3 original entries (S2-D1b, same vault): network 1015 ms, memory 1.0 ms, device 4.2 ms.

Not proven: a real phone (all runs are on a desktop browser). Finding F4 (one device miss, 2026-10-30) has not recurred in the 2026-10-31 runs; once, a reload a few seconds after a rename and a fresh sign-in painted the first row from the network (1622 ms) although the device held the copy. The cause is still open, and the page shows what `start` answered (`start: disk yes|no, hydrated yes|no, N entries, M ms`, also `window.__speedProof.start`) so the next occurrence can be told apart.

### First real app: GilbApp (2026-10-31)

GilbApp took device-store, speed-kit and their peers (vendored tarballs from GilbPlatformCode a48825bc) to keep a device copy of the vault list and the home vault's first Records screen. Live at https://gilb.com/app/ revision 7386443 (GilbApp PR #401).

Reload, measured read-only in Chrome, 4 runs each:

- Vault list: 3.20–3.88 s before, 1.95–2.27 s after.
- First Records row: 2.41–4.87 s before, 1.90–2.29 s after.

What bounds it now: the session answer (`/base/auth/session/token`, 1.76 s that day). The device copy paints only after the session names the person, so the last person's list is never shown to the next.

Tests `test/L1` to `test/L10`, `test/W-live-writes` fake only the network, with answer shapes taken from the server source.
