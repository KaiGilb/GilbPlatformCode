# sealed-frame

Shows untrusted content in a sealed iframe that cannot reach the page, the sign-in or the network: an opaque-origin sandbox with a strict CSP and lockdown script, a typed message protocol, a watchdog and flood limit, and assets loaded only when their sha256 matches.

## What this is

Shows untrusted content in a sealed iframe that cannot reach the page, the sign-in or the network: an opaque-origin sandbox with a strict CSP and lockdown script, a typed message protocol, a watchdog and flood limit, and assets loaded only when their sha256 matches.

One React component, `SealedFrame`, draws `<iframe sandbox="allow-scripts" srcdoc>` with no `allow-same-origin`, so the frame has an opaque origin: it cannot read the page, its cookies or storage, or the sign-in. The frame's page carries a CSP that closes every address (script only from one nonce'd bootstrap and from `blob:`), and a lockdown script that removes what a viewer must not have (peer connections, history, a second tighter policy that lets scripts load from `blob:` only). The viewer's code and the file arrive as bytes by `postMessage`; the frame can fetch nothing.

- `SealedFrame` (default export too): props are `viewer` (the name of a viewer your build lists), `bytes` (a `Blob`), `name`, `onFail(kind)`, and the optional callbacks `onShown`, `onState`, `onLink`, `onEsc`, `onWantFind`, `onWantDownload`, `load` and `loadAsset`. The `ref` is a `SealedFrameHandle`: `cmd(name, value?)` sends a command to the viewer. It draws nothing once the frame has failed.
- `FrameFailKind`: `slow`, `broken`, `updated`, `unreadable`, `locked`, `too-big`, `failed`.
- The message protocol: `readFrameMessage(data)` is the only reader of what a frame says (null for anything unknown, mistyped or over a limit; it never throws); `safeLink(url)` lets only http, https and mailto through, never with a name and password; the types `AppMessage`, `FrameMessage`, `FrameState` and the limits `MAX_STATE_KEYS`, `MAX_STATE_KEY_CHARS`, `MAX_STATE_STRING`, `MAX_LINK_CHARS`, `ASSET_NAME`.
- The frame page: `frameHtml(nonce)`, `frameCsp(nonce)`, `newNonce()`.
- The watchdog limits: `START_LIMIT_MS` 30 s, `BEAT_LIMIT_MS` 10 s, `READY_LIMIT_MS` 30 s, `FLOOD_LIMIT` 200 messages a second, `NEED_LIMIT` 600, `TICK_MS` 500 ms. Only time the person could see counts.
- The loader: `loadFrame(viewer)`, `loadLazyAsset(viewer, name)`, `copyLoaded`, `forgetLoadedFrames`, `FETCH_PARALLEL` (6), `FrameStaleError`. Files are fetched with credentials omitted and accepted only when their sha256 matches the build's list.
- `readTheme()`: the page's colours, radii and font as a plain object for the frame (the 15 variables below).
- `num(v)`: a number as it is, anything else as `null`. It lives here because the viewers that sit on the frame share it.

## What this is not

- Not a viewer. It holds no PDF, Word, Markdown or picture code; the viewer's code is a file your build lists under `virtual:fileview-frames` and the frame runs it.
- Not the file viewer's door. It does not fetch the file, decide a viewer kind, draw a toolbar or find text; those are later units that sit on this one.
- Not a build plugin. It reads the plugin's module but does not supply it.
- Not proof against every hostile file in every browser: see "Known residuals".

## How to take it

Package: `@kaigilb/gilbplatformcode-sealed-frame`

From a clone of this repository, install the unit's folder:

```sh
npm install --install-links react@^19.0.0 <path-to-the-library>/units/sealed-frame
```

Put this line in your app's own `.npmrc` so the unit is installed as a copy and not a link:

```
install-links=true
```

Code that runs inside a frame (a viewer file) imports protocol constants such as `MAX_LINK_CHARS` from `@kaigilb/gilbplatformcode-sealed-frame/frameProtocol`, never from the entry: the entry imports React and `virtual:fileview-frames`, and a viewer bundle must have neither.

The package ships TypeScript source (`src/`) and six plain `.js` files (`src/frame/`) that run inside the frame. Your bundler compiles the TypeScript and must read the six files as text: `frameHtml.ts` imports each as `./frame/<name>.js?raw` (Vite does this out of the box; another bundler needs the same `?raw` rule). Add `src/virtual-fileview-frames.d.ts`'s declaration to your types (it is in the package; `tsc` picks it up when the unit's `src` is included).

## Examples

```tsx
import { useRef } from "react";
import { SealedFrame, type SealedFrameHandle } from "@kaigilb/gilbplatformcode-sealed-frame";

function Viewer({ file }: { file: Blob }) {
  const frame = useRef<SealedFrameHandle>(null);
  return (
    <div style={{ height: 480 }}>
      <SealedFrame
        ref={frame}
        viewer="markdown"
        bytes={file}
        name="notes.md"
        onFail={(kind) => console.warn("the viewer was removed:", kind)}
        onLink={(url) => window.open(url, "_blank", "noopener,noreferrer")}
      />
      <button onClick={() => frame.current?.cmd("zoom", 2)}>Zoom</button>
    </div>
  );
}
```

The component fills its parent (`h-full w-full`, class names only: give the parent a height).

## What the host must supply

- **Nothing for loading.** The loader fetches the viewer's own build files with a plain `fetch` and no credentials; this is not a host call and it stays `fetch`. The consumer's build must include the `fileview-frames-plugin` (a later unit of this library), which supplies the virtual module `virtual:fileview-frames`: `FRAMES[viewer] = { js: { url, sha256 }, assets: { name: { url, sha256 } }, lazy: { url, sha256 } | null }`. `sha256` is `null` in a dev server. Without the module the unit does not build.
- **The fifteen CSS variables** the frame takes from your page, read from `:root` (a variable your CSS does not define is simply not sent): `--paper`, `--paper-2`, `--surface`, `--surface-sunken`, `--ink`, `--ink-soft`, `--ink-faint`, `--line`, `--line-2`, `--accent`, `--accent-ink`, `--accent-soft`, `--sel`, `--r-sm`, `--r-md`. It also sends the body's font family, and `scheme` (`dark` when `<html data-theme="dark">`, else `light`). A change to `data-theme`, `style` or `class` on `<html>` sends the theme again.
- **A parent with a height**, and the optional callbacks above. The `load` and `loadAsset` props replace the loader for a host that loads viewer files its own way.

## Security

Every line below is what keeps an untrusted file from the page, the sign-in and the network. **Do not change any of them.** A test pins each one; `security.test.tsx` also pins the sha256 of each of the six files in `src/frame/`.

| What | Where | Do not change |
| --- | --- | --- |
| `sandbox="allow-scripts"` (never `allow-same-origin`, `allow-top-navigation`, `allow-popups`, `allow-forms`) | `src/SealedFrame.tsx:75` | do not change |
| `srcDoc`, `referrerPolicy="no-referrer"`, `allow=""` | `src/SealedFrame.tsx:76-78` | do not change |
| a second `load` of the frame means it navigated: the frame is removed | `src/SealedFrame.tsx:81` | do not change |
| the CSP string, every directive | `src/frameHtml.ts:22-38` | do not change |
| the nonce must be 32 hex digits | `src/frameHtml.ts:13`, `:49` | do not change |
| the one nonce'd script is the six frame files, lockdown first | `src/frameHtml.ts:41` | do not change |
| the lockdown script: no peer connections, a second policy (`script-src blob: 'wasm-unsafe-eval'`), no `history` or `navigation` | `src/frame/frameLockdown.js` | do not change |
| the frame's own message listener believes only `e.source === parentWin` | `src/frame/frameBootstrap.js` | do not change |
| a message counts only if its source is the frame's own window and not null | `src/frameSession.ts:176` | do not change |
| the flood limit (`FLOOD_LIMIT` 200 a second) | `src/frameLimits.ts:6`, `src/frameSession.ts:165-171` | do not change |
| the `need` limit (`NEED_LIMIT` 600) | `src/frameLimits.ts:11`, `src/frameSession.ts:124` | do not change |
| the watchdog: ready, start and beat limits, visible time only | `src/frameLimits.ts:2-9`, `src/frameSession.ts:185-205` | do not change |
| nothing the frame says is believed beyond what `readFrameMessage` accepts | `src/frameProtocol.ts:92` | do not change |
| links: only http, https and mailto, no name and password | `src/frameProtocol.ts:122-131` | do not change |
| a viewer's file is fetched with `credentials: "omit"` | `src/frameLoader.ts:20` | do not change |
| a file is accepted only when its sha256 matches the build's list | `src/frameLoader.ts:27` | do not change |
| a lazy file is fetched only when its name is in the viewer's own list | `src/frameLoader.ts:107` | do not change |

(Line numbers are those of this unit at 0.1.0.)

## The proof this unit does not carry

The app this unit came from proves the seal in real browsers: `scripts/meter/fileview-seal-proof.mjs` runs hostile viewer code in Chromium, Firefox and WebKit (and Playwright's headless Chromium shell) against the real component, rows r1 to r13, and counts every request, TCP connection and UDP packet that reaches a collector. **It is not ported here.** It needs Playwright and four browsers, a dev server, a collector and the app's own probe page. It is now in the example app: `apps/file-viewer-example`, `npm run seal-proof` (run on 2026-12-14 against this library's own code: chromium 189 PASS / 1 FAIL, firefox 189 PASS / 2 FAIL, webkit 186 PASS / 3 FAIL, chromium-shell 188 PASS / 2 FAIL; every FAIL is one of the Known residuals below). This unit's tests prove the pieces in jsdom (every line of the table above is pinned by value), which is not the same as a browser proving the seal. Do not read a green test run here as a seal proof.

## Do not

- Do not add `allow-same-origin` or any other sandbox token. With both `allow-scripts` and `allow-same-origin` the frame can remove its own sandbox.
- Do not loosen a CSP directive, add a host to one, or put the nonce anywhere a viewer can read it back.
- Do not hand the frame a URL to fetch. It gets bytes by `postMessage` and can fetch nothing.
- Do not use `load` or `loadAsset` to hand over files that have not been checked against a hash.
- Do not render the frame with the person's data in its `name` that you would not show in a tab title: `name` is the iframe's `title`.
- Do not edit the six files in `src/frame/` to "fix" a viewer's need. A change to them is a security change.

## Wrong readings

- "`sandbox=\"allow-scripts\"` is enough." The CSP, the lockdown script, the message reader and the watchdog are each part of the seal; they are tested separately.
- "A removed frame will come back on a re-render." It does not: `SealedFrame` returns `null` after `onFail`. Mount it again with a new `key` to try again.
- "The watchdog counts all time." Only time the page is visible counts, so a hidden tab does not blame the viewer.
- "A mismatched hash means a bad file." The build lists the hash of the file it shipped; after a ship an old name answers with the app's page and status 200. A mismatch gives `FrameStaleError` ("The app has been updated. Reload the page.") and the frame fails as `updated`.
- "The unit has no host members." True: it has none because it calls nothing of the app. It does need the build module and the CSS variables above.

## Known residuals

Copied word for word from the source app's file-viewer README (the seal-proof rows are the source app's, not this unit's):

## Known residuals (seal-proof rows, B5 run; the chromium-shell rows added in B24)
- Chromium, row r6a: a frame that sets its own `location` to another address opens one TCP connection before the app removes the frame; no request is sent. Not stoppable from the page.
- WebKit, row r4c: `<link rel="preconnect">` made by hostile viewer code opens one TCP connection with no request. The hint is not covered by the CSP in WebKit.
- Firefox and WebKit, rows r11a and r11b: viewer code that loops forever freezes the whole page (frames share the page's process there). Only process isolation stops it. Our own viewers do their heavy work in a Worker.
- `chromium-shell` (Playwright's headless shell, a stripped Chromium build that is a seal-proof test target only; no person runs it), rows r11a and r11b: the same freeze as Firefox and WebKit, because that build has no site isolation for frames. Full Chromium (new headless mode, what a person runs) passes both rows. Same reason, same answer: only process isolation stops hostile viewer code that loops forever.

## Changes in 0.1.1

- `package.json` `exports` gained `"./frameProtocol": "./src/frameProtocol.ts"`. `frameProtocol.ts` imports nothing, so the subpath carries no React and no `virtual:` module. One test (`src/frameProtocolSubpath.test.ts`) pins it. No source file changed.

## Where it came from

The GilbApp file viewer, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/components/fileview/SealedFrame.tsx` (lines 1 to 90) to `src/SealedFrame.tsx`.
- `src/components/fileview/frameSession.ts` (1 to 205) to `src/frameSession.ts`.
- `src/components/fileview/frameLimits.ts` (1 to 11) to `src/frameLimits.ts`.
- `src/components/fileview/frameTheme.ts` (1 to 19) to `src/frameTheme.ts`.
- `src/lib/fileview/frameHtml.ts` (1 to 57), `frameProtocol.ts` (1 to 132), `frameLoader.ts` (1 to 126) to `src/`.
- `src/lib/fileview/frameBootstrap.js`, `frameHost.js`, `frameLockdown.js`, `frameNeed.js`, `frameTalk.js`, `frameTheme.js` (whole) to `src/frame/`.
- `src/components/fileview/fileViewWords.ts` (line 81, `num`) to `src/num.ts`.
- Tests: `SealedFrame.test.tsx`, `frameCsp.test.ts`, `frameHtml.test.ts`, `frameProtocol.test.ts`, `frameLoader.test.ts`, `frameLoader.parallel.test.ts`, copied whole.

Copied by script; comments only were scrubbed (internal tags, names). A diff with comments stripped shows only the named changes.

Named changes, and only these (exact before and after):

1. **Paths.** Relative imports, where the flat layout requires it:
   - `SealedFrame.tsx`: `"../../lib/fileview/frameHtml"` becomes `"./frameHtml"`; `"../../lib/fileview/frameProtocol"` becomes `"./frameProtocol"`.
   - `frameSession.ts`: `"../../lib/fileview/frameLoader"` becomes `"./frameLoader"`; `"../../lib/fileview/frameProtocol"` becomes `"./frameProtocol"`.
   - `frameHtml.ts`: each of the six `"./frameX.js?raw"` becomes `"./frame/frameX.js?raw"` (the six scripts are in `src/frame/`).
   - `SealedFrame.test.tsx`: `"../../lib/fileview/frameLoader"` becomes `"./frameLoader"`.
2. **The app's name.** `frameLoader.ts`: `super("GilbApp has been updated. Reload the page.")` becomes `super("The app has been updated. Reload the page.")`.
3. **A test fixture.** `SealedFrame.test.tsx`: the served page `"<!doctype html><title>GilbApp</title>"` becomes `"<!doctype html><title>App</title>"`. It is the page an updated server answers for an old file name; its title has no effect.

New files: `src/index.ts`, `src/virtual-fileview-frames.d.ts` (the declaration, copied by script from the app's `vite-env.d.ts` lines 9 to 22), `src/rawImport.d.ts` (the `*?raw` declaration), `test/virtualFileviewFrames.ts` (an empty stand-in so the tests can resolve the module they mock), `src/exports.test.ts`, `src/security.test.tsx`, `scripts/check-host-agnostic.mjs`.

## Tests

132 tests in 9 files (`npx vitest run`; 0.1.1 added `frameProtocolSubpath.test.ts`, 4). Ported verbatim (path and fixture changes above only): `SealedFrame.test.tsx` 18, `frameCsp.test.ts` 3, `frameHtml.test.ts` 3, `frameProtocol.test.ts` 69 (6 `describe` blocks that run a table of cases), `frameLoader.test.ts` 5, `frameLoader.parallel.test.ts` 4. Added: `exports.test.ts` 10 (every export), `security.test.tsx` 16 (the exact CSP string copied from the source by script, the sandbox attribute and no `allow-same-origin`, the limits, `credentials: "omit"`, the source check, the hash of each frame file, the lockdown script, the ready limit). Left out: every test of the source app that goes through the app's whole file page or its stubbed network (`FileView*.test.tsx`, `TextView.test.tsx`); the real-browser seal proof (above).

The dispatcher's own mutation checks are the ones that count.
