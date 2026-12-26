# kz-see

Headless-browser check for a built site: full-page and above-the-fold screenshots, horizontal overflow, console/page errors, failed requests, axe violations. Self-contained (own `package.json`, own `node_modules`; npm, not pnpm).

## Install (once)

    cd tools/kz-see && npm ci

Needs a Playwright browser in the cache (`~/Library/Caches/ms-playwright`, `chromium_headless_shell-1259` for playwright-core 1.66.0). If missing, the tool says so and names the command: `cd "<this folder, tools/kz-see>" && npx playwright-core install chromium-headless-shell` (about 100 MB, once). A chat's sandbox stops the download, so the person runs it in Terminal.

## Run (absolute path, any cwd)

    node tools/kz-see/kz-see.mjs <dir|http(s)-url> [--out dir] [--route /p]... [--sizes 375x812,360x640,1280x800] [--schemes light,dark] [--dsf 2] [--no-axe] [--lighthouse] [--click sel]... [--scroll px]... [--type sel=text]... [--timeout 20000] [--limit 100] [--json] [--auth user:pass]

Output in `--out` (default `./.kz-see`): `<route-slug>/<w>x<h>-<scheme>-{full,fold}.png`, `report.json`, `report.md` (also printed). A `report.md` or `report.json` there that the tool did not write is left alone: the report then goes to `kz-see-report.md` and `kz-see-report.json`. Open the PNGs listed in the Images section.

### Routes

`--route` is repeatable: `--route / --route /about/`. Each route gets its own folder under `--out` (`/` -> `root/`, `/about` -> `about/`, `/a/b` -> `a__b/`; a clash gets `-2`; the report lists route -> folder). For a directory target `/about` is served from `about.html` or `about/index.html`; `/about/` only from `about/index.html`.

### Lighthouse (`--lighthouse`, off by default, ~5s per route and preset)

Runs Lighthouse once per route on the **desktop** preset and once on **mobile**, and reports each category as an integer 0-100 (Lighthouse 13 has no PWA category; it has `agentic-browsing` instead; the table shows whatever the installed version reports). Full Lighthouse JSON per run: `<route-folder>/lighthouse-<preset>.json`. The report says which browser binary drove it (the bundled `chromium-headless-shell`, falling back to bundled `chromium`). If Lighthouse cannot run, the report holds `lighthouse: {error: "..."}`, every other check still completes, the runs are listed as missing and the exit code is 3. Lighthouse 13 needs Node >= 22.19; the rest of kz-see runs on Node 20.
Test hook: `KZ_SEE_LH_CHROME_PATH=/some/binary` forces the binary (a personal Google Chrome install is refused).

### Interaction (`--click`, `--scroll`, `--type`)

Repeatable, applied in the order given, after load and before the screenshots and measurements (screenshots, overflow and console are taken in the resulting state; axe and Lighthouse see the page as loaded). `--scroll <px>` scrolls down by that many px relative to the current position. `--type 'input[name=q]=hello'` fills the first match; the selector ends at the first `=` outside brackets. A selector that matches nothing within 3s is recorded under "Actions" in the report as FAILED and the run goes on. Example: the "Go" button turned a red box blue; the full-page PNG shows it.

### Locked targets (`--auth user:pass`, or env `KZ_SEE_AUTH`)

For a preview that asks for HTTP Basic auth (the locked preview, any username). Prefer `KZ_SEE_AUTH` on shared machines: a `--auth` flag is visible to other users in the process list (`ps`). The flag wins over the env var; the split is at the FIRST colon, so the password may contain colons. Playwright gets `httpCredentials` restricted to the target's origin, so third-party requests never see them. Lighthouse drives its own Chrome and gets `extraHeaders: { Authorization: Basic ... }`; known limit: Lighthouse sends extra headers to every request of the page, third-party ones included (use it on pages with no third-party calls, or skip `--lighthouse`). The password is never printed or written: the report shows `auth: "<user>:***"`, and the saved Lighthouse JSON has its header value masked. Without `--auth`, a target that answers 401 prints `kz-see: <url> answered 401: it is locked; pass --auth user:pass or set KZ_SEE_AUTH.` on stderr (the run still completes and the PNGs then show the 401 page; a page that answers 400 or higher counts as a missing check, so the exit code is 3).

    KZ_SEE_AUTH=x:the-password node tools/kz-see/kz-see.mjs https://preview.<project>.pages.dev --out ./.kz-see-locked
    node tools/kz-see/kz-see.mjs https://preview.<project>.pages.dev --auth x:the-password --sizes 375x812

### Copy-pasteable (from any project, any cwd)

    node tools/kz-see/kz-see.mjs ./dist --out ./.kz-see --route / --route /about/ --lighthouse --click '#menu-toggle' --scroll 600

The full-page shot is taken with movement reduced (`prefers-reduced-motion`), so a part that moves while it scrolls into view, or holds the screen, comes out whole; the fold shot keeps the movement. Before the full-page shot kz-see scrolls the page top to bottom (max 60 viewport steps), waits up to 5 s for every rendered `<img>` to load (so `loading="lazy"` photos show), and restores the scroll. The fold shot is taken before that.
Rendered images still at naturalWidth 0 are counted as `brokenImages` per combo (report.json, last column of report.md); this never changes the exit code.

`--timeout` (ms) is the longest wait for loading a page; a page that never rests can hold one picture for up to 30 s. `--limit` (seconds) is the longest the whole run may take: at the limit the report is written with what there is, and it names what is missing.

Exit 0 = every check was run (findings are reported, not thrown); exit 3 = the run ended but checks are missing (the report says INCOMPLETE and lists them); exit 2 = wrong call or no browser.

## Inside a chat's sandbox

The tool finds this out by itself: when the browser does not start the normal way, it runs it in one process, with a fresh browser for each picture and each axe scan (Lighthouse too). The report's Browser line says which way was used. In one process the browser is less protected, so it opens only addresses on this computer (a built folder, `localhost`, `127.0.0.1`, `[::1]`); a page there can still load things from elsewhere, or lead there. Do not write your own browser script; use this tool. `KZ_SEE_ONE_PROCESS=1` forces this way.

## Safety

Directories are served on `127.0.0.1`, ephemeral port, only files under the target. Browser: bundled `chromium-headless-shell` (fallback `chromium`, then default); never Chrome.app, never a user profile. Server and browser close on exit, SIGINT and SIGTERM. Only processes the tool started are stopped. Lighthouse drives its own throw-away chrome with a fresh temp profile (never a real one) that is killed and deleted after every run and on signals. axe-core is injected from local `node_modules`.
