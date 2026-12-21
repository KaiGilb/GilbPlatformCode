# website-starter

The **Engine A website starter**: a Nuxt 3 static-content website (pages and blog from Markdown, SEO, images, brand tokens, dark mode, a section menu) that builds with **only Node and npm**. `npm ci` then `npm run build` gives a finished static site in `dist/`, with its quality gates. It needs no pnpm, no ImageMagick and no GitHub sign-in.

- `site/` is the starter itself. It is written by the export tool of the starter's source repository and is **never edited by hand**: `npm test` here fails when a file in it changed (`test/site-unedited.test.mjs`).
- `scripts/take.mjs` takes `site/` into a project folder and gives it the site's own name.
- `LICENSE` is the library licence; a taken site gets it as `LICENSE-GilbPlatformCode.txt`.
- Third-party source: none is copied into `site/`. Its dependencies are installed from npm (their licences are in the installed packages); the packed blocks in `site/vendor/` are this library's own `web-units/`.

Needs Node 22.13 or newer and npm.

## Take it

The project folder may be one GilbApp has already prepared (`.git/`, `.gitignore`, `.npmrc`, `.npm-cache/`, `.claude/`: anything whose name starts with a dot is left alone). If it already holds `AGENTS.md`, `CLAUDE.md`, an `index.html` or any other file, `take.mjs` refuses, lists them and writes nothing. It never overwrites or deletes.

**From a clone** (it also asks GitHub, read only, that the clone is as new as `main`, and refuses an old one):

```
git clone --depth 1 https://github.com/KaiGilb/GilbPlatformCode.git .gilb-library
node .gilb-library/web-apps/website-starter/scripts/take.mjs . --name "Hilltop Bakery" --remove-library
```

**From a downloaded archive** (no `.git`, so nothing is checked and it says so):

```
curl -L -o library.zip https://github.com/KaiGilb/GilbPlatformCode/archive/refs/heads/main.zip
unzip -q library.zip -d .gilb-library
node .gilb-library/GilbPlatformCode-main/web-apps/website-starter/scripts/take.mjs . --name "Hilltop Bakery" --remove-library
```

(On Windows use `Invoke-WebRequest` and `Expand-Archive`, or the browser, for the download.) `--no-update-check` skips the GitHub check, at your own risk.

The library copy may lie inside the project (`.gilb-library/` above, for an agent that can only write inside the project). `take.mjs` allows that and adds it to `.gitignore`. The site does not need it and it does no harm if it stays. `--remove-library` makes `take.mjs` remove it after a successful take, and only when that is safe: the copy lies inside the project, its top folder is a real folder (not a link) whose name starts with a dot and holds only this library, and a clone is unchanged (origin is the GilbPlatformCode address, HEAD is the commit taken, nothing changed, untracked, ignored or stashed, no extra local commits). Otherwise it keeps the folder, says why in one line and still exits 0. The commit stays readable as `libraryCommit` in `STARTER-SOURCE.json`. Then, in the project folder:

```
npm ci
npm run build
```

and read `AGENTS.md` first. When `take.mjs` cannot put the starter in place it ends with: `Engine A is not in place. Tell the person this in plain words before you build anything else.`

## What `take.mjs` sets

The name in `design-tokens.json`, the logo text, the home page and a test; a safe package name in `package.json` and the project name in `wrangler.toml`; it drops the `license` field, keeps `STARTER-SOURCE.json` and adds the library commit when it is known (`libraryCommit`), and merges the starter's lines into the project's `.gitignore` after the person's own.

## Tests

`npm test` (no install needed): the take script's tests and the check that `site/` was not edited by hand. CI (`units.yml`, job `website-starter`) also takes the starter into an empty folder and runs `npm ci`, `npm test` and `npm run build` there, and checks that `dist/index.html` exists.
