# website-starter-react

The website starter in React: a content website (pages and blog from Markdown, pictures, brand
colours, dark mode, a contact form) made with React 19, Vite 8, React Router 7 and Tailwind 4, that
builds with **only Node and npm**. `npm ci` then `npm run build` gives a finished static site in
`dist/`, with its quality gates. It needs no other tool and no GitHub sign-in.

- The first request delivers the finished page. No server program makes or sends it.
- The browser gets no script unless a part of the page needs one.
- The build refuses a page that is not finished, sends a script it does not need, has a picture
  without a size, or has a link that leads nowhere.

`site/` is the starter itself. `scripts/take.mjs` takes it into a project folder and gives it the
site's own name. `LICENSE` is the library licence; a taken site gets it as
`LICENSE-GilbPlatformCode.txt`. No third-party source is copied into `site/`; its dependencies come
from npm, and the packed parts in `site/vendor/` are this library's own `web-units-react/` (the file
`SOURCE` beside each names the commit it was packed from).

Needs Node 22.13 or newer and npm.

## Take it

The project folder may be one GilbApp has already prepared (`.git/`, `.gitignore`, `.npmrc`,
`.npm-cache/`, `.claude/`: anything whose name starts with a dot is left alone). If it already holds
`AGENTS.md`, `CLAUDE.md`, an `index.html` or any other file, `take.mjs` refuses, lists them and writes
nothing. It never overwrites or deletes.

**From a downloaded archive** (no `.git`, so it cannot be checked against GitHub and it says so):

```
mkdir -p .gilb-library && curl -sSfL https://codeload.github.com/KaiGilb/GilbPlatformCode/tar.gz/refs/heads/main | tar -xz -C .gilb-library
node .gilb-library/GilbPlatformCode-main/web-apps/website-starter-react/scripts/take.mjs . --name "Hilltop Bakery" --remove-library
```

(On Windows use `Invoke-WebRequest` and `Expand-Archive`, or the browser, for the download; those take
the zip, `https://github.com/KaiGilb/GilbPlatformCode/archive/refs/heads/main.zip`.)

**From a clone** (it also asks GitHub, read only, that the clone is as new as `main`, and refuses an old one):

```
git clone --depth 1 https://github.com/KaiGilb/GilbPlatformCode.git .gilb-library
node .gilb-library/web-apps/website-starter-react/scripts/take.mjs . --name "Hilltop Bakery" --remove-library
```

`--no-update-check` skips the GitHub check, at your own risk.

The library copy may lie inside the project (`.gilb-library/` above, for an agent that can only write
inside the project). `take.mjs` allows that and adds it to `.gitignore`. `--remove-library` removes it
after a successful take, and only when that is safe: the copy lies inside the project, its top folder
is a real folder (not a link) whose name starts with a dot and holds only this library, and a clone is
unchanged (origin is the GilbPlatformCode address, HEAD is the commit taken, nothing changed,
untracked, ignored or stashed, no extra local commits). Otherwise it keeps the folder, says why in one
line and still exits 0. Then, in the project folder:

```
npm ci
npm run build
```

and read `AGENTS.md` first. To publish, follow `docs/PUBLISH.md`; for your own domain,
`docs/OWN-DOMAIN.md`. When `take.mjs` cannot put the starter in place it ends with:
`Engine A is not in place. Tell the person this in plain words before you build anything else.`

## What `take.mjs` sets

The name in `design-tokens.json`, the logo's spoken name, and any sample text that shows the starter's
name; a safe package name in `package.json` and `package-lock.json` and the project name in
`wrangler.toml`. It drops the `license` field, writes `STARTER-SOURCE.json` (`commit` and `date` of the
library commit the site came from, both `null` when not known, and `starter`), and merges the starter's
lines into the project's `.gitignore` after the person's own.
The starter's logo, pictures and sample pages stay, and the build keeps asking for your own (gate G7).

Exit code 0: taken. 1: refused or failed. 2: called wrong.

## Tests and maintenance

`npm test` here needs no install: the tests of the take script. The tests of the site are in `site/`
(`npm ci`, `npm test`). After changing a sample in `site/`, run `node check-starter-hashes.mjs --write`
(gate G7 uses the list).
