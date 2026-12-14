Needs: base-origin, file-viewer, lws-records, lws-session-bridge, vault-origin-rule

# file-view-hosts-gilbplatform

The file viewer's host for GilbPlatform vaults: reads a file's bytes from the vault that holds it (signed, bounded, every failure named), saves it to disk, and words each outcome.

## What this is

The file viewer's host for GilbPlatform vaults: reads a file's bytes from the vault that holds it (signed, bounded, every failure named), saves it to disk, and words each outcome.

`file-viewer` never fetches: it asks a host for the three things that reach outside it. This unit is that host for an app on GilbPlatform. It is a named copy of what GilbApp's file detail page did at the same three places, so a file shows, fails and downloads the way it does there.

- `gilbPlatformFileViewHost()`: the `FileViewHost` of `file-viewer`, with its three members. Give it to the viewer with `FileViewHostContext.Provider`.
  - `readFile(file, { maxBytes })`: `downloadFileOutcome(file.id, file.entityUri ?? null, { maxBytes })`. GET `/files/<id>` at the origin of the vault the file's entity URI names, signed with the sender-constrained credential first and the bearer credential second, `credentials: "omit"`. A file over `maxBytes` is refused on its `content-length` before the body is read, and a body with no length is read in pieces and the transfer is cancelled when it passes the bound. Every answer is a value: `ok`, `gone` (a 404 at the file's own vault), `unaddressed` (a 404 where no vault was addressed: a statement about our reach, not about the vault), `forbidden` (401 or 403, or not signed in) or `failed` (with the status, or null for a transport error, and the reason the server sent or `too large` or `empty body`). When the two credentials both fail, the more informative answer is returned.
  - `saveFile(file)`: `downloadFileToDisk(file.id, file.name, file.entityUri ?? null)`. Reads the file with no bound, then clicks a link that carries the file's name; the address is put back on the next tick.
  - `fetchMessage(outcome, name)`: `fileFetchMessage(outcome, name)`. The sentence for an outcome; only `gone` says the file is no longer in the vault.
- The copies are exported too, for an app that wants one alone: `downloadFileOutcome`, `FILE_RESOURCE_URL`, `downloadFileToDisk`, `fileFetchMessage`.

## What this is not

- Not a sign-in. The session is set once with `setLwsAuth` (or `configureLiveApp` of `lws-session-bridge`); this unit reads it and sets nothing.
- Not a file list. Which files a vault holds is a different read; this unit reads one file's bytes.
- Not `file-download-outcome` and not `file-words`. Those are older cuts of the same two functions: `file-download-outcome` has no empty-body answer and no streamed bound, and `file-words` words some sentences differently. This unit takes the app's current code as a named copy and leaves both units as they are.
- Not an upload and not a delete.

## How to take it

Package: `@kaigilb/gilbplatformcode-file-view-hosts-gilbplatform`

Put `install-links=true` in your app's `.npmrc`, so the units are installed as copies with their own dependencies (one copy of each unit, so one copy of each one's module state). The package ships TypeScript source (`src/`); your bundler compiles it. From a clone of this repository, `node scripts/peers.mjs units/file-view-hosts-gilbplatform` prints the install line:

```sh
npm install --install-links react@^19.0.0 <path-to-the-library>/units/base-origin <path-to-the-library>/units/class-merge <path-to-the-library>/units/file-view-image <path-to-the-library>/units/open-popups <path-to-the-library>/units/picture-bound <path-to-the-library>/units/record-types <path-to-the-library>/units/sealed-frame <path-to-the-library>/units/sheet-history <path-to-the-library>/units/signin <path-to-the-library>/units/svg-xml-kit <path-to-the-library>/units/svg-note <path-to-the-library>/units/text-view <path-to-the-library>/units/file-viewer <path-to-the-library>/units/vault-origin-rule <path-to-the-library>/units/lws-session-bridge <path-to-the-library>/units/lws-records <path-to-the-library>/units/file-view-hosts-gilbplatform
```

The viewer's six document kinds also need the sealed-frame build setting: see `file-viewer`'s README ("The sealed frames") and `fileview-frames-plugin`. This unit adds no build setting of its own.

Before any file is read, set once at start-up: the platform's origin (`setBaseOrigin` of `base-origin`), the system-vault hosts (`setSystemVaultHosts`), and the credential (`setLwsAuth`, or one call to `configureLiveApp`). `apps/file-viewer-example` does this in `src/main.live.tsx`.

### Origins

| Setting | Production value | Why |
| --- | --- | --- |
| Platform origin (`setBaseOrigin`) | the apex, `https://gilb.com` | Only the apex marks the landing vault and reaches each vault's own node. A file is asked for at the origin of the vault its entity URI names; the apex is the fallback when no vault is named, and a 404 from it is `unaddressed`. |
| Sign-in origin | the identity host, `https://id.gilb.com` | Codes and accounts live there. This unit does not call it; `signin` does. |
| DPoP proof origin | the identity host | The edge forwards apex API calls there. Set by `lws-session-bridge`. |

### Styling

None. This unit draws nothing. The viewer's styling is in `file-viewer`'s README.

## Examples

One complete wiring: the host, the provider and `FileView`. This is the file `test/example.tsx`, which a test renders; the README holds it word for word.

```tsx
import { FileView, FileViewHostContext, clearFileBytes, type ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import { gilbPlatformFileViewHost } from "@kaigilb/gilbplatformcode-file-view-hosts-gilbplatform";

// Once, at start-up, before any file is read: the platform's origin and the signed-in session. `configureLiveApp` from
// `lws-session-bridge` does both (see its README); this host reads them and sets nothing.
const host = gilbPlatformFileViewHost();

export function Viewer({ file }: { file: ViewFile }) {
  return (
    <FileViewHostContext.Provider value={host}>
      <FileView file={file} />
    </FileViewHostContext.Provider>
  );
}

// At sign-out: the viewer keeps the bytes it read in memory for the session.
export function onSignOut() {
  clearFileBytes();
}
```

## What the host must supply

This unit is the host. What it needs from the page:

- the platform's origin and the system-vault hosts, set with `base-origin`;
- a signed-in session, set with `lws-session-bridge`'s `setLwsAuth` (the credential signs each read and each save);
- `fetch` and, for a save, `document`, `URL.createObjectURL` and `URL.revokeObjectURL` (a browser).

## Do not

- Do not use it with a session that is not set: the read throws `lws-session-bridge: call setLwsAuth(<host>) once at start-up` and the viewer shows its failure line.
- Do not pass `null` as an entity URI when you hold one. With none, the read goes to the platform origin, which holds no vault's files, and a 404 is `unaddressed`.
- Do not install two copies of `base-origin`, `lws-session-bridge` or `file-viewer`: each holds module state.
- Do not change `file-download-outcome` to match this unit. It is a hub (many dependents); a change there is a patch of its own, proved with its dependents.

## Wrong readings

Kept as the source has them (extraction does not fix them).

- "`vaultOriginOf` is the app's." The library's `vault-origin-rule` reads the platform origin from `base-origin` where the app reads a build setting, and takes the local-rig test from `setLocalRigHosts` where the app tests the host name `localhost`. On a local rig, call `setLocalRigHosts(["localhost"])`, or a local origin answers as a foreign host and a 404 is `unaddressed`.
- "`dpopReadAuth` and `bearerHeaderFor` are the app's." They are the library's seam (`lws-session-bridge`): a call to the credential the app set, after the platform-host rule. The app's own bodies hold the token mint and the proof and are not copied. The `NotSignedInError` of the seam carries one more optional field, `platformSentence`; its message is the app's.
- "`FILE_TOO_LARGE` and `FILE_EMPTY_BODY` are written here." They are the two constants of `file-viewer`, imported, so the viewer and the host compare the same text.
- "A file listed larger than 50 MB is refused here." The viewer refuses it before it asks; `readFile` sees only a file listed within the limit.
- "Download has a bound." It has none: `saveFile` reads the whole file.
- "The save link is clicked in a new tab." It is clicked in the page, with the file's name.

## Where it came from

The GilbApp file reads, source repo `KaiGilb/GilbApp`, commit `e45779dfba74085f10844e122e00acb6f3b41230`:

- `src/lib/base/files.ts` lines 148-152 (`authHeader`), 395-413 (the doc of `downloadFileOutcome`), 419-472 (`readAnswer`, `readBodyWithin`, `outcomeRank`) and 474-552 (`downloadFileOutcome`) and `src/lib/base/config.ts` lines 688-689 (`FILE_RESOURCE_URL`) to `src/readFile.ts`.
- `src/lib/base/files.ts` lines 368-393 (`fileFetchMessage`) to `src/fetchMessage.ts`.
- `src/lib/base/fileHooks.ts` lines 425-460 (`downloadFileToDisk`) to `src/saveFile.ts`.
- New: `src/host.ts`, `src/index.ts`.

Copied by script (`sed -n`). A diff with comments stripped shows only the named changes below.

Named changes, and only these:

1. `BASE_ORIGIN` is `baseOrigin()` (`downloadFileOutcome`, one place); `authHeadersFor(url, method)` is `bearerHeaderFor(url, method)` (`authHeader`, one place).
2. The imports come from the library's units: `vault-origin-rule` (`vaultOriginOf`), `base-origin` (`baseOrigin`), `lws-session-bridge` (`NotSignedInError`, `bearerHeaderFor`, `dpopReadAuth`), `lws-records` (`serverReasonOrNull`), `file-viewer` (`FileFetchOutcome`, `FILE_TOO_LARGE`, `FILE_EMPTY_BODY`).
3. Comments: internal cycle tags, an agent name, a person name and two hosts taken out.

Tests ported from the source (same inputs and expectations; hosts renamed to `example.test`; the credential seam is `setLwsAuth` where the source mocked its dpop and token modules): `downloadFileOutcome.c161.test.ts` (`readFile.addressing.test.ts`), `files.legs.test.ts` (`readFile.legs.test.ts`; the seam is mocked as the source did and the vault host is foreign to the platform origin, as it was in the source; its `print` test is left out), `files.b7stream.test.ts` (`readFile.stream.test.ts`), `files.qa2.test.ts` (`readFile.noDpop.test.ts`), `files.s9fix.test.ts` (`readFile.bound.test.ts`). Left out: `components/records/fileDownloadVaultDoor.c161.test.tsx` (drives the Attachments page).
