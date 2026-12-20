# starter-app

The first code of a new GilbPlatform app. It runs on a computer and on a phone, loads its style, signs a person in and out, sets up a vault for each new person's records, and lets them share that vault. It has no records of its own: you add yours.

**Connected to the App Style Studio from the start: fonts, buttons, windows, headings.** When the style file (`public/style.tokens.json`) changes (for example the GilbApp bridge writes it after "Use this style"), reload the page and the whole style shows: the fonts it names are copied into `public/fonts/` and `public/fonts.css` by the `styleAppFonts()` plugin in `vite.config.mjs`, the buttons read `--gs-button-*`, the cards, sheets and drawer read `--gs-window-*`, and the headings read `--gs-font-heading`. No prompt run and no extra step. `public/fonts/`, `public/fonts.css` and `style-app-files.manifest.json` are made files, left out of git like `dist/`. `npm run proof:connected` (with `npm run dev:fake` running) shows it in Chrome.

Everything it does is the `starter-app` unit (`units/starter-app` of the GilbPlatformCode library) and the units that one joins. This folder adds only the app's own settings, its default style file, the place for its record screens, a fake-platform mode and its tests.

<!-- take: from here to the next take mark is for the library only; take.mjs replaces it in a new app -->
## Take it for a new app

You need Node 22 or later, Chrome for the browser proof, and a clone of the library (the starter is in the clone once its pull request is on `main`):

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
node GilbPlatformCode/apps/starter-app/scripts/take.mjs my-app --id myapp --name "My App" --port <your own dev port>
cd my-app
npm install
npm test
npm run dev:fake
```

**Choose the port.** Any localhost port that nothing listens on and no other project of yours uses: `lsof -nP -iTCP:<port> -sTCP:LISTEN` prints nothing for a free one. `take.mjs` refuses 5197 and 5251 (Gilb's own) and 5173 and 8787 (tool defaults that collide between projects). Without `--port` the new app keeps the starter's own 5262: change it in `vite.config.mjs` before you run it beside the starter or another taken app.

`take.mjs` first checks that the clone is at GitHub's main (it asks GitHub read only, with `git ls-remote`, and writes nothing into the clone) and refuses an older clone, printing the command that updates it. `--no-update-check` skips the check, for offline work, at your own risk.

`take.mjs` copies this folder to `my-app` (which must not exist yet and must be outside the library), and renames it:

| It sets | Where | From |
|---|---|---|
| the app's short id | `appId` in `src/settings.ts`, `name` in `package.json` | `--id` (lower-case letters, digits, hyphens) |
| the app's name | `appName` in `src/settings.ts`, `<title>` in `index.html` | `--name` |
| the vault name suffix | `vaultNameSuffix` in `src/settings.ts` | `--suffix`, else the id without hyphens |
| the dev port | `vite.config.mjs`, `scripts/browser-proof.mjs` | `--port`; without it the starter's 5262 is kept, and you change it yourself |
| where the units are installed from | every `file:` line in `package.json` | the library clone the script was run from |

It also gives the new app's README its own title and puts a short "Where this app came from" in place of this section.

The units are installed as copies from that clone (`install-links=true` in `.npmrc`, which is copied). Keep the clone where it is, or change the `file:` paths.

`npm install` reports advisories (6 on 2026-11-21) in the test and build tools: vitest, vite and what they bring. `npm audit --omit=dev` reported 0 that day: nothing of them is in the built app.
<!-- take: end -->

## What you still set by hand

1. **`vaultType` in `src/settings.ts`, before the first live sign-in.** It ships empty, and `take.mjs` leaves it empty. It is the full address of the GilbVeda type that says what one person's vault in your app stands for ("Ann's houseplants", "the bookings Ben takes as a hairdresser"): the whole the vault stands for, not one record in it and not the app. You get it from Agent.Concept. Hand over the app's name, what one person's vault stands for in the requester's own words, and the kinds of record with their fields. The answer is the address for `vaultType`, the record type and the field terms.
   - Until it is set, run only `npm run dev:fake`. `npm run dev` then shows a set-up page, asks no server anything and makes no vault.
   - Never invent an address and never keep a test address. Never borrow the type of a person's main vault, of an app's own vault, of a vault or a thing in general, a note type, or another app's type that means something else. The platform accepts any address that resolves, so it will not stop you.
   - If another app already uses a type with the same meaning, you get that type, and both apps open the same vaults.
2. **`styleSheetUrl` in `src/settings.ts`**, when you have chosen a style in the App Style Studio: the address it shows after Save. Until then `public/style.tokens.json` (the platform's default style) is the app's style; you may edit that file.
3. **`public/icon.svg`**, the page icon.

4. **The Agent section, if the app has an agent** (`src/agent/`). It is the example of running the app's own agent by name from its AppResource vault, on the person's own Claude Code: a text box, a button, the answer, and the error on the page. Set `appVault` (the vault the first publish printed) and `name` (the agent's tag) in `src/agent/agentSettings.ts`. The owner's AI makes the agent available to users with `set_app_agent_access`, after the owner's yes; the agent's text is sent to each user's own AI. The code is `findAppAgent` plus `sendTurn` with `agentEntry` (the `claude-code-client` README, "Run an agent from your app's AppResource vault") and the app's own bridge (`appId` is the app's `appId` setting, so the bridge never replaces GilbApp's). No agent: delete the `agent` line in `src/sections.tsx` and the `src/agent/` folder.

## Run it

| Command | What it runs |
|---|---|
| `npm run dev:fake` | The app against a fake platform that lives in the page. Nothing leaves the page and nothing is kept between loads. Sign in as `ann@example.test`, `ben@example.test` or `cara@example.test` with the code `000000`. |
| `npm run dev` | Only after `vaultType` is set. The app against GilbPlatform production (`https://gilb.com`, sign-in at `https://id.gilb.com`), from `http://localhost:<your port>`. A local app needs no registration. You sign in with your email and the code sent to it. The first sign-in makes your vault for the app. |
| `npm run build` | Type check, build into `dist/`, then a check that the build does not hold the fake platform. |

`npm run build` and `npm test` go through `scripts/with-config.mjs`: it loads `vite.config.mjs` with Node itself and gives it to Vite and Vitest with their own config-file loading switched off, because that loading (esbuild) reads every parent folder of the app and fails in Codex's Windows sandbox, where the sandbox user may not list the top of the user folder ("Cannot read directory ... Access is denied"). A project made earlier can take over the script and the two `package.json` lines (`build`, `test`), and rename its `vite.config.ts` to `vite.config.mjs` (keeping the port in it as text; the app has exactly one config file).

A test rig sets `VITE_PLATFORM_ORIGIN` and `VITE_ID_ORIGIN` in its environment instead of the two production origins.

Open the fake mode on a phone-sized window (or your browser's device toolbar) to see the phone layout: below 840 px the menu is a drawer behind the Menu button; below 600 px Share and Sign out are in that drawer.

## Run its tests

```sh
npm test            # the app on the fake platform, and the placeholder screen (in the library also the take script, which is not copied)
npm run typecheck
npm run build
```

`npm test` signs two people in on the fake platform, makes each their vault, shares one vault with the other person and opens it, and signs out. No test reaches a real server.

`test/catches.test.ts` fails `npm test` when a `catch` block, a `.catch(handler)` or the second argument of `.then(ok, handler)` in `src/` drops the caught error instead of throwing it on, returning it or logging it; a `// dropped on purpose: <why>` line directly above passes it (Rule_Code_fail-loud.Catch).

For a real browser you need Chrome on the machine (set `CHROME` to its path when it is not found). Start `npm run dev:fake` in one terminal, then in another:

```sh
npm run proof:browser -- <folder-for-screenshots>
```

It drives headless Chrome through every screen and state the fake mode can reach, at four window sizes: 1280 x 800 (26 steps), a phone at 390 x 844 and a small phone at 375 x 667 (27 steps each, with the menu drawer), and a short wide window at 1280 x 480 (the first 8 steps, as far as the opening screen). The last two are shorter than the opening screen, so its centre scrolls there.

- the sign-in card: empty, an email typed, the code step, a wrong code, the name step with a free name, with a refused name, a name another person took after it was checked, and what the card says then;
- the start: a failed start with Try again, the sentence shown while the vault is made, signing out, and the notice of a sign-out the sign-in server was not told of;
- the frame: the person's own vault with the opening screen's text; the centre reached with Tab, with a name and a focus ring, and scrolled to its last line with the End key where it is taller than the window; the menu drawer opened from the keyboard (no focus ring around the drawer itself); a vault shared for viewing; a long account name;
- the vault chooser: while it reads, the list, and a list that could not be read;
- the share sheet: while it reads, the empty list, a refused entry, two people, the Remove question, a removal that failed, and a vault the person does not control.

After each step, once in the light look and once in the dark one, it runs axe-core in the page (WCAG 2.1 A and AA) and measures **every text on the page**: each element that holds text, what is typed in a field, and each placeholder (which axe-core does not measure). The colour of each is worked out from the drawn colours over every background under it, with a placeholder's own opacity counted in. A text under 4.5:1 fails the step, and so does a text on a picture or a gradient, which it cannot measure. Per size it writes a light and a dark screenshot of each step, `contrast.txt` (per step and look: how many texts, the lowest, everything under 4.5:1, and what was not judged), `readings.json` (every reading) and `errors.txt` (the console errors). It exits 1 on any failed step, axe-core finding, low text or console error.

Run it again after you change the style or add a screen. What it does **not** measure: the colours under the pointer and on focus; things that are not text (borders, icons, focus rings); a control that is turned off; text another layer covers (the page behind an open sheet, which is measured in the steps where it is open to view); text a style sheet draws itself (`::before`, `::after`); other browsers than Chrome; the set-up page shown before a vault type is set; anything on the live platform; and your own record screens until you add steps for them.

## Add your records

The starter has no records. A new app adds its screens for one kind of record in two places:

1. **`src/records/`**: your screens to list, add, change and delete the record. Replace `RecordsHome.tsx` (and delete `test/recordsHome.test.tsx`). Until you do, `RecordsHome.tsx` is the opening screen: in a person's own vault it says what the starter is ("Your app, your users' data", "This is only the beginning") and shows the vault's address. The browser proof's step `signed-in-own-vault` checks those two headings, and its step `centre-by-keyboard` expects that screen to be taller than the two short windows; change both checks with the screen.
2. **`src/sections.tsx`**: one line per section, for example `{ id: "plants", label: "Plants", render: (ctx) => <PlantList ctx={ctx} /> }`. A section with `detail: (ctx) => ...` also gets the right region, for one record's detail.

The open section and the open vault are kept in the page's address (`?section=`, `?vault=`), so a reload opens the same place. Keep your own navigable state (a selected record, a filter) in the address too, not in memory or in browser storage.

Each section gets `ctx`:

- `ctx.vault.vaultId`: the open vault. Name it as the vault of every record call. `ctx.vault.canWrite` false means view only: offer no add, change or delete.
- `ctx.actor`: the person's own address, the source of what they save.
- `ctx.signal`: pass it to every read, and start none once it has aborted (sign-out started).
- `ctx.vaultRefused()`: call it when the platform answers 403 for the open vault.

What a person has typed in your screen stays while they open the menu, Share or the vault chip. It is gone when they open another section or another vault: each starts afresh.

Before you write code that saves a record, get its GilbVeda type and field terms from Agent.Concept. Then take the record units from the library. A record screen has no Save, Cancel or Edit button: its fields save as the person types (RuleUiSaveAsYouType). Take record-autosave for that; adding a record makes it at once and opens it.

| Library card | Folder in the library | What it is for |
|---|---|---|
| `t:VaultRecord.client` | `units/lws-records` | read, create, change and end one record; pass `{ idempotencyKey }` on a create that may be retried |
| `t:VaultRecord.sync` | `units/record-sync` | the list of records of a type, and what changed |
| `t:VaultRecord.autosave` | `units/record-autosave` | the fields of a record screen save as the person types: no Save, no Cancel, no Edit |
| `t:VaultSelfCard.find` | `units/own-card` | the person's own card, the source of what they save |

To add a unit to this app, ask the library for the install line and run it here: `node <library>/scripts/peers.mjs <unit>` prints every unit the one you want needs, in order, with the `npm install --install-links …` line (replace `<path-to-the-library>` in it). Each unit's README says what the host must supply. The origins and the credential are already set: do not call `setBaseOrigin` or `setLwsAuth` again, and do not make a second credential.

## What is in this folder

| File | What it is |
|---|---|
| `src/settings.ts` | every name, origin and type of the app |
| `src/sections.tsx`, `src/records/` | the app's sections and its record screens |
| `src/App.tsx`, `src/main.tsx` | the start: settings check, style and credential before the first render, then the app |
| `src/fake.tsx` | the fake mode; loaded only by `vite --mode fake` |
| `public/style.tokens.json` | the app's own style file (the platform's default style) |
| `scripts/connected-proof.mjs` | `npm run proof:connected`: writes two styles in turn and checks that fonts, button, window and heading follow each on a reload |
| `styles/app.css` | Tailwind for the frame, and the app's own few rules |
| `scripts/` | `with-config.mjs` (build and test), `check-build.mjs`, `browser-proof.mjs`, and in the library `take.mjs` |

## Not yet proven live

Proven so far only against the fake platform, on 2026-11-21. Not yet run against GilbPlatform production:

1. Sign-in from a local port with a real emailed code, and staying signed in across a reload.
2. The first sign-in making the person's vault for the app on production. It needs a real `vaultType`; the starter under its own name has none, so this is run on an app taken from it.
3. Share, the access list and Remove between two real people, and the second person opening the shared vault. This also shows what name production sends for a person in the list: where it sends none, the row reads what the key is and the end of the key.
4. A style read from a saved style sheet (`styleSheetUrl`).
5. A real phone. A phone on your network cannot sign in to a local build (production admits localhost only), so this waits for a deployed build.
