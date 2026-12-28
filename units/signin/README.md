# Sign-in unit

Sign in, sign-in, start-up: opens an app's own vault on first sign-in (creates it once), then hands the app that vault (`useLiveStart`). Reusable GilbPlatformCode login artefact. One email one-time-code card, the DPoP proof every signed-in call carries, the session credential an app holds after sign-in, and a machine agent's sign-in. Not a second login. Passkey offer is host wiring, not this unit.

## What this is

The email one-time-code card, the DPoP proof on every signed-in call, the session credential an app holds, a machine agent's sign-in, and creating a named vault and listing the vaults a person can reach.

Four entries:

| Entry | What it is | React |
|---|---|---|
| `.` | The card (`SignInCard`, `VaultNameStep`) and everything in `./core` | yes (peer) |
| `./core` | Headless: the HTTP calls, DPoP proofs, the transport, the pending-mailbox key | no |
| `./session` | `SessionCredential`: the token and DPoP key a signed-in app holds | no |
| `./machine` | `MachineCredential`: a worker signs in as its own registered client | no |

`./signin.css` styles the card; "Styling" (under "Take") lists its variables.

## Injected (never baked)

| Input | Meaning |
|---|---|
| `app.id` | Storage prefix, e.g. `"gilbapp"` |
| `app.productName` / `app.title` | Words on the card |
| `app.origin` | Vault-server origin. No trailing slash. Not hardcoded. |
| `app.returnTo()` | Absolute URL branded into the one-time-code email |
| `auth` | Host-supplied request / verify / name. HTTP helpers live in `./core`. |
| `dpopMintUrl` | `./session` only. The DPoP session bridge URL. Optional. |
| `idOrigin`, `clientId`, `key` | `./machine` only. The identity origin, the registered client, its private key. |
| `transport` | Optional on every HTTP call. Default: the global `fetch`, looked up per call. |

The taking application is not the data of record. This module writes no vault facts. Browser `sessionStorage` / `localStorage` hold only a 15-minute pending mailbox key `${appId}.pendingSignInEmail`. The session token and the DPoP key are held in memory. On a cookieless page they are also kept in IndexedDB on that page's origin, together with the renewal credential when one was issued, for up to 14 days from last use; see "Stays signed in across a reload".

## Wire (paths join the injected origin)

```
POST {origin}/base/auth/email/request-code
{ "email": "<mailbox>", "return_to"?: "<absolute url>" }

POST {origin}/base/auth/email/verify-code
{ "email": "<mailbox>", "code": "<6 digits>", "dpopJwk": {}, "name"?: "<vault slug>", "renew"?: true, "renewWindowSec"?: <seconds> }

POST {origin}/base/auth/email/renew     DPoP proof only (no Authorization, no ath)
{ "renew": "rsi1.<familyId>.<secret>" }
→ { "token", "renew", "renewExpiresAt", "principal" }

POST {origin}/base/auth/sign-out        Authorization: DPoP <token>, DPoP proof
→ 204

POST {origin}/onboard/api/name-prep
POST {origin}/onboard/api/check-name
```

JSON keys `email`, `code`, `return_to`, `dpopJwk`, `name`, `principal` are the existing auth contract. They are not vault datoms. Do not write `a:email` for sign-in.

Session bridge (`./session`, only when the host passes `dpopMintUrl`):

```
POST {dpopMintUrl}            credentials: include, X-Base-Csrf: 1
{ "dpopJwk": {} }
→ { "access_token", "expires_in"?, "cnf"?: { "jkt" }, "principal", "vault"?, "vaults"?: [{ "vaultId", "modes" }] }
```

401 is `NotSignedInError` when the platform says the token is bad (or sends no body). A 401 that names the request's DPoP proof (htu, htm, iat, jti, ath, an invalid proof, an unsupported scheme) is `RequestRefusedError` ("The platform refused this request: <sentence>"): the sign-in is fine, the request is wrong. Both carry the platform's sentence as `platformSentence`. The sentence lists, with `verify.ts` lines, are in `src/platformRefusal.ts`. 403 is `OriginNotAllowedError` (this app's origin is not admitted). A 2xx with no token is refused.

Reachable vaults after a code sign-in (`./session`). verify-code returns no vault list, and the bridge above is first-party only, so a third-party app reads the list itself:

```
GET {origin}/lws/vaults       credentials: omit, Authorization + DPoP, Accept: application/ld+json, application/json
→ { "vaults": [{ "vaultId", "modes" }], "complete", "incompletePeers" }
```

`REACHABLE_VAULTS_PATH` is that path. A list that cannot be read, or that is partial (`complete: false`), leaves the sign-in in place and sets `session.vaultsProblem`.

Machine token (`./machine`):

```
POST {idOrigin}/base/oauth/token        DPoP: <proof>, x-www-form-urlencoded
grant_type=client_credentials
client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer
client_assertion=<ES256 JWS: iss = sub = clientId, aud = the token URL's htu, exp = iat + 60 s, jti>
scope=base.write
→ { "access_token", "token_type": "DPoP", "expires_in", "scope" }
```

Every authenticated call carries two headers: `Authorization: DPoP <token>` and `DPoP: <proof>`. The proof's `htu` is derived from the URL of the request being made, so a call to a vault is signed for that vault's own host. There is no parameter to choose `htu`; that parameter would be the defect.

## Session credential (`./session`)

```ts
import { SessionCredential } from "@kaigilb/gilbplatformcode-signin/session";

const session = new SessionCredential({
  dpopMintUrl: `${ORIGIN}/base/auth/session/dpop-token`, // optional: first-party only, re-mints from the session cookie
});
await session.signInWithCode(ORIGIN, email, code);       // verify-code with the credential's own key
const headers = await session.authHeaders("GET", url);   // Authorization + a fresh DPoP proof
```

- One DPoP key per credential. The kit makes it (private half non-extractable), or the host passes `key` for a key the kit cannot hold, such as a Secure Enclave signer: `{ publicJwk, sign }`, where `sign` returns a raw 64-byte ES256 signature. A DER signature is refused with an error that says DER.
- Concurrent callers share one mint. It re-mints inside a 60 s guard band. A token whose expiry cannot be read counts as lasting 5 minutes. `authHeaders(method, url, freshForMs)` re-mints first when the token would not last `freshForMs`.
- `invalidate()` is the re-mint after a 401. It keeps the in-memory key and drops the stored access token. A renewal credential on that record stays, so a reload can renew. `invalidate(true)` is sign-out: a mint already on the wire is dropped, a kit-made key is replaced, and the slot becomes a signed-out marker. That marker holds no credential and no key. Only a later fresh sign-in replaces it. A host-passed key is never dropped and never stored.
- Never cache `authHeaders`. Each proof is single-use.
- `proofHeadersFor(method, url, accessToken)` (since 0.2.16) gives `{ Authorization: "DPoP <accessToken>", DPoP }` for a request made with ANOTHER token bound to this credential's key, for example a service token got by token exchange. The proof is signed with the held key and carries `ath` for that token. `proofWithoutToken(method, url)` gives one proof string with no `ath`, for a call that sends the sign-in token in its body, such as the token-exchange `POST {origin}/base/oauth/token`. Both build `htu` from the URL with query and fragment dropped, make a fresh proof every call, throw `NotSignedInError` when no sign-in is held (they never make a key for a signed-out credential), and never return the key.
- `signInWithCode` then calls `loadReachableVaults(origin)`: `GET {origin}/lws/vaults`, one fresh proof, cookies omitted. A trailing slash on `origin` is removed. Modes narrow to read and write; an entry with no `vaultId` is dropped. `principal` and `vault` stay as they were. A list problem does not throw: the request was unreachable, not 2xx, not readable, `vaults` was not an array, `complete` was false, or the proof could not be built because the token runs out inside the 60 s guard. The vaults stay as they were when no list was read, and `session.vaultsProblem` is the sentence. The list is stored only on the token the read started with. A sign-out while the proof is built or while the request is on the wire throws `NotSignedInError` and stores nothing. A newer sign-in, or a plain `invalidate()`, stores nothing and does not throw.
- After a code sign-in the session holds each reachable vault's `vaultId` and `modes`. For names, parents and the landing flag, call `listReachableVaults` (units/reachable-vaults).

## Machine credential (`./machine`)

```ts
import { importMachineKey, MachineCredential } from "@kaigilb/gilbplatformcode-signin/machine";

const key = await importMachineKey(env.MACHINE_JWK); // P-256 private JWK, held as a worker secret
const machine = new MachineCredential({ idOrigin: ID_ORIGIN, clientId, key: key! });
const headers = await machine.authHeaders("POST", url);
```

The token is reused until 30 s before it expires. `invalidate()` after a 401. A refusal, an unreachable endpoint, a 2xx with no token, and a 2xx whose body is not JSON are `MachineTokenError` (`status` 0 means no answer arrived).

## Start-up in 15 lines

`useLiveStart` is the whole start-up of a live app: restore the sign-in or show the card, find or make the person's own app vault (first sign-in creates it, once), then say ready. Stages: `"signin"` (show the card), `"opening"` (show `step`), `"ready"` (show the app), `"error"` (show `error`, offer `retry()` and `signOut()`), `"signing-out"` (the sign-out is running: show "Signing out...", start no read).

```tsx
import { SignInCard, useLiveStart } from "@kaigilb/gilbplatformcode-signin";
import { SessionCredential } from "@kaigilb/gilbplatformcode-signin/session";
import "@kaigilb/gilbplatformcode-signin/signin.css";

const credential = new SessionCredential();                       // module level: one per page
const APP = { id: "myapp", productName: "MyApp", title: "MyApp", origin: ID_ORIGIN, returnTo: () => window.location.origin };
const VAULT = { represents: MY_TYPE_IRI, nameSuffix: "myapp", storageKey: "myapp" }; // the app's own vault type

export function Root() {
  const s = useLiveStart({ credential, idOrigin: ID_ORIGIN, app: APP, vaultConfig: VAULT });
  if (s.stage === "ready") return <App vault={s.vault!} actor={s.actor!} vaults={s.vaults} signOut={s.signOut} />;
  if (s.stage === "signin") return <SignInCard {...s.signInProps} />;
  if (s.stage === "error") return <div role="alert">{s.error} <button onClick={s.retry}>Retry</button> <button onClick={s.signOut}>Sign out</button></div>;
  return <p role="status">Opening your vault... ({s.step})</p>;
}
```

- `vault` is the person's own app vault (`ListedVault`); `actor` is their own address (their landing vault's id, else the app vault's); `vaults` is every vault they reach; `principal` is who signed in. They are set only when `stage` is `"ready"`.
- Pass stable `credential`, `app` and `vaultConfig` (module constants): a new one restarts the start-up.
- `error` is a sentence in plain words (the platform's own words when it sent them). `retry()` works only from `"error"`; it never makes a second vault, because a half-made vault is finished, not repeated (`createAppVaultService`).
- `signOut()` first sets `stage` to `"signing-out"` and aborts `signal`, then asks the server to end the sign-in (`credential.signOut(idOrigin)`: `POST {origin}/base/auth/sign-out`, signed with the held token, answer 204; the server ends the device key and its renewable credentials), then drops the key and the stored sign-in and goes to `"signin"`. A `SessionCredential` has `signOut`; a credential without it (a fake, a host key) only clears locally, as before. If the server call fails (no network, a non-204 answer), the sign-out still finishes locally and the card stage carries `signOutNotice`, a plain sentence (`SIGN_OUT_NOT_RECORDED`): "You are signed out on this device, but the sign-in service could not be told. Your sign-in there ends by itself." Show it above the card. A second `signOut()` while one runs joins it; `start()`, `signedIn()` and `retry()` do nothing until the card shows.
- No reads after sign-out. `signal` (`AbortSignal`) aborts at the start of sign-out and is a fresh one once the card shows. The 3-line app pattern: (1) `const { signal, stage } = useLiveStart(...)`; (2) pass `{ signal }` to every `fetch` the app starts; (3) start no read while `stage !== "ready"` (an effect that reads checks `signal.aborted` first and returns). Do not abort a signing in flight; the credential already refuses a proof after sign-out.
- Renew window. A credential that stores asks verify-code for a renewable sign-in; `new SessionCredential({ renewWindowSec })` (an integer from 300 to 1209600, else `TypeError`) shortens how long it stays valid from last use. Not set, the client asks for 14 days (the server default when `renew` is sent without a window). The server caps a window above 14 days at 14 days, it does not refuse it. After sign-out the renew credential is refused.
- `vaultShortName(vault)` is a header name for a vault; `sentenceOfStartError(err)` is the sentence the hook uses. Both are in `./core` too.
- Words for the library card: sign out server, no reads after sign out, renew window.
- Not React? `createLiveStart(options)` (in `./core`) is the same machine: `getState()`, `subscribe()`, `start()`, `signedIn()`, `retry()`, `signOut()`, `dispose()`.

## Take

```ts
import { SignInCard } from "./src/index.ts";
import "./src/signin.css";

<SignInCard app={hostApp} auth={hostAuth} onSignedIn={() => { /* host adopts token */ }} />
```

Headless (no React):

```ts
import { requestSignInCode, verifySignInCodeHttp, generateDpopKeyPair, dpopHeaders } from "./src/core.ts";
```

### Installing it into your app

Your app needs TypeScript 5.7 or later, with `strict` on. The source uses the generic `Uint8Array<ArrayBuffer>`, which an older compiler rejects ("Type 'Uint8Array' is not generic"), and without `strict` the card does not typecheck.

Install it as a copy, not a link, so your app has one copy of React. First put this line in your app's own `.npmrc` (the unit's own `.npmrc` does not apply to your app's install):

```
install-links=true
```

In the GilbApp chat, a project folder the chat made already has this line: the bridge writes it when it makes the folder. A coding agent may not write `.npmrc` (Claude Code refuses it as a sensitive file), so when the line is missing it asks you to add it, and until then it passes `--install-links` to every `npm install` and `npm ci`.

Then install it:

```sh
npm install --install-links <path-to-the-library>/units/signin
```

Every later `npm install` and `npm ci`, CI included, then keeps the copy. Without that line a plain install makes a link, the unit brings a second copy of React, and the app fails with "Invalid hook call" and a type error that "two different types with this name exist". A one-off `npm install --install-links <path>` works only until the next plain install, and `npm ci` then refuses the lock file.

### Styling

`./signin.css` styles the card with plain CSS (`gilb-signin-*` class names; no framework). Every colour is a variable you may set on the page or on a parent of the card. Unset, it falls back to a token of the style the app loads (the names `style-runtime` and `editorial-tokens` write), and last to a fixed value for an app with no style.

| Variable | What it colours | Falls back to |
|---|---|---|
| `--signin-card` | the card's background | `--surface`, then `#fbfaf8` |
| `--signin-ink` | the card's text: title, labels, what is typed, the free name and its address | `--ink`, then `#161514` |
| `--signin-muted` | the help lines | `--ink-faint`, then `#808080` |
| `--signin-line` | the card's and the fields' border | `--line`, then `#cececd` |
| `--signin-field` | a field's background | `--surface`, then `#fefdfb` |
| `--signin-brand` | the button's background and the focus ring | `--accent`, then `#3698a2` |
| `--signin-on-brand` | the button's label | `#fefdfb` |
| `--signin-link` (since 0.2.14) | the Change email link | `--signin-brand`, and so on |
| `--signin-sheet` | the background of the new vault's address | `--tint-hi` (since 0.2.14), then `#fff` |
| `--signin-error-ink` | the text of the error box | `#8b0000` |
| `--signin-error-bg` | the error box's background | `#ffdada` |
| `--signin-error-text` (since 0.2.14) | the sentence that refuses a name, which stands on the card and not in the box | `--signin-error-ink`, then `#8b0000` |

Themes: the card has no light or dark rule of its own. It is as light or as dark as the variables and tokens above.

**Contrast (WCAG 2.1 AA, 4.5:1).** `src/signinContrast.test.ts` works each text's contrast out from the sheet, for an app with no style, for `style-runtime`'s default style and for the editorial tokens, light and dark. As measured on 2026-11-21:

- The card's own text, what is typed, the error box and (since 0.2.14) the new vault's address read at 4.5:1 or better in every one of those looks.
- **In a dark look, set two variables yourself.** The Change email link is the brand colour, and the sentence that refuses a name is a fixed dark red: on the default style's dark card they read at 3.73:1 and 1.78:1. Set `--signin-link` and `--signin-error-text` to colours your style keeps readable in each look. With `style-runtime` that is `--signin-link: var(--accent-ink); --signin-error-text: var(--bad);` (measured in Chrome on 2026-11-21 on the default style's dark card: 4.50:1 and 7.62:1, and axe-core then found nothing on any step of the card in either look). The unit does not do this by itself, because in a light look those two tokens are other colours than the ones the card draws today, and every app that takes the card would change.
- Do not set `--signin-error-ink` to a light colour for a dark look unless you also set `--signin-error-bg`: it is the text of the error box, whose background is a fixed light pink (a light red on it read at 1.81:1).
- The help lines read under 4.5:1 unless the app sets `--ink-faint` or `--signin-muted` to a colour that does (3.78:1 with the default style, which writes neither; 3.52:1 with the editorial tokens' own `--ink-faint`).
- With no style at all, the link (3.26:1) and the button's label (3.35:1) are under 4.5:1: set `--signin-brand`.
- The card sets no colour for a field's placeholder: it is the browser's, or your CSS reset's.

## Use a vault you already have (a project vault)

When the app works in one named vault the person already has (for example the project's vault), sign in with the code sign-in only. Do not call `useLiveStart`, `ensureAppVault` or `createAppVaultService`. `useLiveStart` and `createLiveStart` open through `createAppVaultService`, and `ensureAppVault` finds a vault of the app's type or makes one with `createNamedVault`.

Sign in, keep the one `SessionCredential`, then address the vault by the `vaultId` `listVaults` returns:

```ts
import { SignInCard } from "@kaigilb/gilbplatformcode-signin";
import { SessionCredential, makeSignInAuth } from "@kaigilb/gilbplatformcode-signin/session";
import { findVaultByName, listVaults, normaliseVaultName, sameVaultHost } from "@kaigilb/gilbplatformcode-signin/core";

const credential = new SessionCredential(); // holds the token after the code is accepted
const auth = makeSignInAuth({ credential, origin: ID_ORIGIN, productName: "MyApp" }); // leave createsVault unset
// <SignInCard app={app} auth={auth} onSignedIn={() => void openProject()} />

async function openProject() {
  const vaults = await listVaults(ID_ORIGIN, { credential });
  const project = findVaultByName(vaults, "the-project");
  // project.vaultId is the namespace later calls address.
  // sameVaultHost(project.vaultId, knownUrl) matches on the host when the segment is unknown.
}
```

Headless, the same three steps. Omit `name` so verify-code does not ask for a new vault:

```ts
await credential.signInWithCode(ID_ORIGIN, email, code);
const vaults = await listVaults(ID_ORIGIN, { credential });
const project = findVaultByName(vaults, "the-project");
```

`name` is the display name ("TestCreateApp2"); `shortName` is the platform's short name ("testcreateapp2"). Never compare `v.name` to `normaliseVaultName(x)`. Use `findVaultByName(vaults, raw)` (since 0.2.13), which compares `(v.shortName ?? normaliseVaultName(v.name ?? "")) === normaliseVaultName(raw)`.

`signInWithCode` stores the token on the credential, then reads `GET /lws/vaults` into `session.vaults` as `{ vaultId, modes }` and leaves `session.vault` null. The vault's `name`, and its `shortName` when the platform sent `podName` with `podNameKnown`, are on the `listVaults` result. `makeSignInAuth` without `createsVault: true` makes `completeNamedVault` reject with a sentence that making a vault is not part of the product, so the card does not finish by creating one.

## Make a vault for your app

`createNamedVault` posts once to `{origin}/base/vault/create-named` (signed, DPoP):

```
{ "name": "<vault name>", "represents": "<GilbVeda type IRI>", "parentVault"?: "<entity of a vault from listVaults>" }
```

`represents` is REQUIRED and must be the full IRI of a live GilbVeda type (for example a person type or your app's own type). The platform refuses a vault without one ("represents is required: ..."), and the kit throws before any network call when it is empty. Success is 201 `{ vault, vaultId, name, parent, represents, created: true }`. A refusal (400, 403, 404, 502, 503) throws `VaultRequestRefusedError` carrying `status` and `platformMessage`, the platform's `message ?? error` word for word. It is posted once and never retried: the platform has no idempotency.

The platform normalises every name: lower-case, only a-z and 0-9 kept, and `user` when nothing is left. `johndeveloper-sailboats` is saved as `johndevelopersailboats`, so look it up by `normaliseVaultName("johndeveloper-sailboats")`, not by what was typed. `checkVaultName` answers the normalised `name` and the raw text in `requested`; it carries `suggestion` (a free name) and `message` only when the name is taken. When the platform changed the name it also sends `normalized: true` and a `note` ("'johndeveloper-sailboats' is saved as 'johndevelopersailboats' ..."); both are returned, and absent otherwise. Show `note` to the person.

```ts
import { checkVaultName, createNamedVault, listVaults, normaliseVaultName } from "@kaigilb/gilbplatformcode-signin/core";

const origin = "https://<your-vault-host>";                      // injected, never baked
const check = await checkVaultName(origin, "johndeveloper-sailboats");
const name = check.available ? check.requested! : check.suggestion;  // suggestion only when taken
if (!name) throw new Error(check.message);
const made = await createNamedVault(origin, { name, represents: "<GilbVeda type IRI>" }, { credential });
const again = (await listVaults(origin, { credential })).find((v) => (v.shortName ?? normaliseVaultName(v.name ?? "")) === normaliseVaultName(name));
console.log(made.vaultId === again?.vaultId, again?.represents, again?.isLandingVault);
// a vault's address is https://<name>.gilb.com/vault, e.g. https://johndevelopersailboats.gilb.com/vault
```

The `vaultId` create-named answers is `https://<slug>.<domain>` plus the segment the platform returns: `/vault` on production, `/base` on a single-store setup. The code assumes neither. Match a made vault in `listVaults` by its normalised name or by host (`sameVaultHost(a, b)`), not by the full `vaultId` string. `vault` (the entity URI) is absent when the answer did not carry it.

The platform answers 202 instead of 201 when the mint is partial: the vault's facts are committed but the register commit did not happen. The result then has `complete: false`: send the same request again to finish it. `createNamedVault` never retries for you; `ensureAppVault` does it with the rules in "The 202 rule" below.

`credential` is the `SessionCredential` the app signed in with. `listVaults(origin, { credential, transport? })` reads `GET {origin}/lws/vaults` signed the same way `loadReachableVaults` does and returns `{ vaultId, modes, name?, shortName?, represents?, isLandingVault, partOf?, partOfEntity?, entity? }[]`. `entity` is the vault's entity URI (the `@id` of its node); it is what `createNamedVault`'s `parentVault` must be, exactly. A `vaultId` is refused as a parent. The parent must also be a vault the caller MINTED: the live platform answers any other parent with 403 `You do not own parent vault <entity> — nest only under vaults you have minted` (GilbPlatform `src/auth/create-named-vault.ts:312` and `:571`). The sign-up landing vault is not minted by the caller in this sense, so to make an app vault, create it top-level (no `parentVault`) unless the caller minted the parent. `entity` is absent for a bare namespace the platform lists without an `@id`. `represents` is a string whether the platform sent a string or `{"@id": ...}`. An entry with no `vaultId` is dropped.

### The `auth` for the card: `makeSignInAuth`

`SignInCard` takes an `auth` (`requestCode`, `verifyCode`, `prepareName`, `checkName`, `completeNamedVault`). `makeSignInAuth` from `./session` builds it, so an app does not copy 15 lines (five apps had):

```ts
import { SessionCredential, makeSignInAuth } from "@kaigilb/gilbplatformcode-signin/session";

const credential = new SessionCredential();
const auth = makeSignInAuth({ credential, origin: ID_ORIGIN, productName: "PictureRecords" });
// <SignInCard app={app} auth={auth} onSignedIn={...} />
```

`origin` and `productName` are the app's (the unit holds neither). `transport` is optional. `verifyCode` runs `credential.signInWithCode`, so the credential holds the token. `completeNamedVault` rejects with "Creating a new vault is not part of <product>. Sign in with an account that already has a vault." unless you pass `createsVault: true`, which makes it resolve (the name was already sent by `verifyCode`). A wrong code is still `CodeRejectedError`.

### Local development

Any free localhost port works with no setup, for a third-party app too. Run your dev server on a port of your choice (allocate it through the dev-ports rule), and the app signs in with the email code. Checked against production on 2026-11-15 with CORS preflights only: `http://localhost:5333` is admitted by both the sign-in host and a user-vault host, and no `Access-Control-Allow-Credentials` comes back. So no cookie is sent, and the token is already in the verify-code answer.

Ports 5197 and 5251 are Gilb's own rigs. Production adds the credentials header (cookies) for those two only. A third-party developer does not need them: use any other port, and the app signs in without a cookie. Do not take 5197 or 5251 for your app.

Only localhost is admitted. A real phone on your LAN, opening your build at `http://192.168.x.x:<port>`, cannot sign in to a local build today. Production does not admit that origin, and no workaround is promised.

`credentialsForPageOrigin(location.origin)` makes the decision: "include" on the platform's own pages and on `http://localhost:5197` / `:5251` (also 127.0.0.1 and [::1]), "omit" on every other page. Pass `credentials: "include" | "omit"` to `SessionCredential`, `makeSignInAuth` or `useLiveStart` to override it. The renewal call is always "omit".

## The app's own vault

`ensureAppVault` finds the signed-in person's own vault of your app's type, or makes it exactly once. `createAppVaultService(deps, cfg)` wraps it so that `open(principal, onStep?)` holds one run per person: two calls at once (React StrictMode, two effects) share it; after it ends, success or failure, the next call runs fresh. `reset()` drops the memos. All of it is in `./core` and the main entry; no React, no new peer.

```ts
import { checkVaultName, createAppVaultService, createNamedVault, listVaults } from "@kaigilb/gilbplatformcode-signin/core";

const cfg = { represents: "<GilbVeda type IRI>", nameSuffix: "houseplants", storageKey: "myapp" }; // the unit holds no IRI, no host
const svc = createAppVaultService(
  {
    list: () => listVaults(origin, { credential }),
    checkName: (n) => checkVaultName(origin, n),
    create: (body) => createNamedVault(origin, body, { credential }),
    onStep: (s) => setStatus(s), // "listing" | "creating" | "finishing"
  },
  cfg,
);
const { vault, vaults, created } = await svc.open(principal);
```

- **Own vault** (`findOwnAppVault`): only among vaults of the type (`vaultsOfType`, which accepts the IRI with or without one trailing "/") that the person can write. In order: (1) the id remembered for this person, if still listed; (2) a vault whose short name (else name) equals the wanted name; (3) a numbered variant: the wanted name followed only by digits (`annhouseplants2` yes, `annhouseplantsxyz` no). Several numbered variants: the lowest number wins. `GET /lws/vaults` has no owner flag, so "own" is this rule over the remembered id and the name.
- **Wanted name** (`wantedAppVaultName`): the landing vault's short name, else its name, else the first label of its host; plus `nameSuffix`; then `normaliseVaultName`. With no landing vault it throws a sentence; it never invents a name.
- **Memory** (`lastUsedVault`, `rememberLastVault`): per person and `storageKey`, in `<storageKey>:own:<principal>`, `<storageKey>:last:<principal>` and `<storageKey>:pending:<principal>`. The default store is `localStorage`, guarded on every read and write (Safari private mode throws); pass `store: null` for no memory. Clearing writes an empty string, which reads as nothing.
- **Top level only.** The body is `{ name, represents }`; there is no `parentVault`. The platform refuses a parent the person did not mint.

### The 202 rule

create-named answers 201 (made) or 202 (partly made). Sending the IDENTICAL request again completes a 202 (GilbPlatform `src/auth/create-named-vault.ts:466-471` and `:511-517`). check-name never says "yours": for a name the person holds half-made it answers "taken, suggest name2", so asking it again after a 202 makes a second vault. So `ensureAppVault`:

1. chooses the name (check-name once, taking its suggestion when taken) and stores it as **pending** before the first POST;
2. on `complete: false` reports `"finishing"`, waits `sleep(2000)` and sends the same body again, at most 2 more times;
3. still 202: throws `PartialVaultError` (its `vaultName` is the half-made name; not `name`, which is the Error's own field) and keeps the pending name;
4. the next call finds a pending name and sends it again without calling check-name, whatever caused the earlier stop (a 202, a closed tab, a crash).

Errors are thrown unchanged. The pending name is cleared ONLY when (a) the create completed (201), or (b) it threw a `VaultRequestRefusedError` with a 4xx status (400 to 499) and no 202 was seen for this name in this call: a definite "no" before anything was made. It is KEPT for an unreachable platform, any status of 500 or more, any error at all after a 202 (so 202 then 503, or 202 then 409, keeps it), and `PartialVaultError`. The rule is the exported function `keepsPending(e, saw202)`. Why: the platform may have half-made the vault, and a forgotten name makes the next check-name answer "taken, suggest name2", which makes a second vault. On success the pending name is cleared, the vault list is read again and the new vault is found by the id the answer gave (`sameVaultHost`), else by name; if the list still lacks it, a sentence is thrown rather than a made-up vault.

## Testing the sign-in form

Taken from `src/SignInCard.tsx`. These selectors are stable; the card already sets them.

- Email field. A label with the text `Email`, `htmlFor` `gilb-signin-email-${app.id}`, which is the input's `id`. `getByLabelText("Email")` and `getByRole("textbox", { name: "Email" })`. `data-testid="sign-in-email"`. Placeholder `you@domain.com`.
- Send button. `getByRole("button", { name: "Send Code to Email" })`. While the request runs the accessible name is `Sending a code…` and the button is disabled. `data-testid="sign-in-send-code"`.
- Code field. No label and no `aria-label`, so `getByLabelText` does not find it. It is a textbox, `data-testid="sign-in-code"`, `id` `gilb-signin-code-${app.id}`, placeholder `6-digit code`. Select it with that test id.
- Verify. There is no verify button. When the code field holds 6 digits the card calls `verifyCode` itself.

The code step also renders `Change email` (`data-testid="sign-in-change-email"`, `getByRole("button", { name: "Change email" })`). The vault-name step renders `Create my vault` (`data-testid="create-vault-button"`).

## Do not

- Do not sign every call for the identity host. A vault call signed that way is refused with 401 `DPoP proof htu does not match the request URI`.
- Do not persist the DPoP key or the token to `localStorage`, and do not write a second copy beside the session credential's IndexedDB record. The credential stores the CryptoKey objects itself on a cookieless page. An app does not export the private key.
- Do not treat a native bridge that sends no `Origin` header as proof that the platform admits your app. Admission is measured from a browser origin.
- Do not call a platform host through a proxy that rewrites the host. The server compares `htu` with the host it received.

## Changes in 0.2.16

Patch release, additive. `SessionCredential` has two new methods that sign with the held sign-in key: `proofHeadersFor(method, url, accessToken)` and `proofWithoutToken(method, url)`. An app that trades its sign-in token for a token for an outside service needs both: a proof with no `ath` for the trade, and a proof with `ath` for each call made with the new token. Before, only `authHeaders` could sign, and only for the sign-in token itself. Nothing else changed.

## Changes in 0.2.15

Patch release, additive only. A sign-in restored from the store that a test left in the browser is now removed by `createLiveStart` / `useLiveStart`, which goes to the `"signin"` stage with `signOutNotice` set to the new `SAVED_SIGN_IN_FROM_TEST`: "Your saved sign-in was from a test and was removed. Sign in again." It used to stop on the error stage, and the person had to know to press Sign out.

- All of these must hold: the answer's status is 401; the sentence is `Untrusted token issuer: <address> ...`; the address's host is `test` or ends in `.test` (reserved names); and the sign-in was restored from the store, not made in this page. Anything else shows the error screen and keeps the sign-in.
- Two tabs: only the refused sign-in is removed. When another tab has stored a different one since, it stays and the start-up runs once more with it.
- New: `isTestIssuerRefusal(err)`, `SAVED_SIGN_IN_FROM_TEST`, `SessionCredential.discardRestored()` and the optional `LiveStartCredential.discardRestored`. A credential of your own without it is cleared with `invalidate(true)`.
- Where live sign-ins are kept did not change: people signed in today stay signed in.

## Changes in 0.2.14

Patch release: the card's style sheet only. No call, export, prop or wire field changed.

- The background of the new vault's address (`--signin-sheet`) falls back to `--tint-hi` before white. It was a fixed white, and in a dark look the card's light text on it read at 1.2:1. In a light look `--tint-hi` is white, so nothing changes there; with no style it is white as before.
- New variable `--signin-link` for the Change email link. Unset, the link is the brand colour, as before.
- New variable `--signin-error-text` for the sentence that refuses a name. Unset, it is `--signin-error-ink`, as before.
- The README has a "Styling" part: every variable, what it falls back to, and what a host must set for a dark look.
- New test `src/signinContrast.test.ts`. It also pins the colours the light look drew in 0.2.13, for three kinds of app.

## Changes in 0.2.13

Patch release, additive. New `findVaultByName(vaults, raw)` (also in `./core`): finds a listed vault by `shortName`, else by its normalised display name. The README examples compared `v.name` to a normalised name, which never matches a display name such as "TestCreateApp2".

## Changes in 0.2.12

Patch release, additive only. `useLiveStart` / `createLiveStart` sign-out now calls the server: new optional `LiveStartCredential.signOut?(origin)` (a `SessionCredential` has it), called before the local clear; a failed call still clears locally and sets `signOutNotice` (`SIGN_OUT_NOT_RECORDED`). New stage `"signing-out"` and `signal: AbortSignal` (aborts at the start of sign-out; `start`, `signedIn` and `retry` do nothing while it runs). New state field `signOutNotice`. A caller whose credential has no `signOut` keeps the old behaviour apart from the new stage and signal. Renew window: no code change, the `renewWindowSec` option already existed on `SessionCredential`; this README now says how it behaves.

## Changes in 0.2.10

Patch release, additive only. New `src/liveStart.ts` (`createLiveStart`, `vaultShortName`, `sentenceOfStartError`, also in `./core`) and `src/useLiveStart.ts` (`useLiveStart`, React): the whole live-app start-up on top of `createAppVaultService`. See "Start-up in 15 lines". New dev dependencies for the hook's test only (`@testing-library/react`, `react-dom`, `jsdom`).

## Changes in 0.2.9

Patch release, additive only. New `src/appVault.ts`: `ensureAppVault`, `createAppVaultService`, `findOwnAppVault`, `vaultsOfType`, `wantedAppVaultName`, `lastUsedVault`, `rememberLastVault`, `PartialVaultError`. See "The app's own vault". The create-named source refs in this README are `src/auth/create-named-vault.ts:312` and `:571`.

## Changes in 0.2.8

Patch release, additive only.

- New `makeSignInAuth({ credential, origin, productName, transport?, createsVault? })` in `./session` (`src/signInAuth.ts`): the `auth` the card takes. See "The `auth` for the card".
- `ListedVault` gains `shortName?`, the platform's `podName`, read only when `podNameKnown` is true. It is never worked out of a host.
- README: the allowed localhost dev ports, and the platform source lines for the parent rule corrected to `src/auth/create-named-vault.ts:312` and `:571`.

## Changes in 0.2.1

After an email-code sign-in (signInWithCode) the session holds no vault list, until a token renewal brings one. Call listReachableVaults (units/reachable-vaults) after sign-in for the vaults this person can reach; do not read them from the session. `signInWithCode` adopts the token with an empty vault list. No code changed.

## Verify (in this artefact)

```sh
cd units/signin
npm install
npm test
npm run typecheck
npm run check:host-agnostic
```

Tests mock fetch or run a local `node:http` server. They prove request shape, host injection, proof shape and the credential's races, not a live mailbox. The host-agnostic check fails when any source line names a host on its fixed list (see `scripts/check-host-agnostic.mjs`), or when a headless entry (`core`, `session`, `machine`) or a file it imports reaches anything but a sibling module. The one exception is the first-party page-host literals in `credentialsForPageOrigin` (`src/http.ts`): each appears once, and they classify the page for the verify-code cookie decision rather than naming a request target.

## Source

The private `gilb-signin` package, 0.5.0. The card keeps this unit's host-agnostic default: the vault-address preview shows when check-name returns an `address`, or else when name-prep returns a `webIdDomain`.

## Changes in 0.2.11

A local app on any localhost port except 5197 and 5251 signs in with no cookie. `credentialsForPageOrigin(origin)` takes the full page origin: "include" for gilb.com / www.gilb.com (any port) and for `http` loopback pages on port 5197 or 5251, "omit" for everything else. `credentialsForPage(hostname)` is deprecated (a hostname cannot show the port): "include" only for gilb.com hosts, "omit" for loopback. New `credentials?: "include" | "omit"` option on `SessionCredential`, `makeSignInAuth` and `useLiveStart`, and a per-call option on `signInWithCode`. The bridge mint follows the same rule. Renewal stays "omit".

## Changes in 0.2.2

verify-code sends cookies only on a first-party page. `credentialsForPage` answered "include" for an exact hostname of gilb.com, www.gilb.com, localhost, 127.0.0.1 or [::1], and "omit" for every other page and for a page with no location. (Superseded below: a localhost page is first-party only on port 5197 or 5251.) An explicit credentials option still wins. An attested third-party origin gets no Access-Control-Allow-Credentials, so "include" there made the browser drop the verify-code answer. The token is already in the JSON.

`signInWithCode` reads the reachable vaults from `GET /lws/vaults` after the code is accepted. verify-code returns none, and the session-cookie bridge is first-party only, so a third-party app was left with `vaults: []`. A list that cannot be read or is only partial stays signed in; `session.vaultsProblem` is the sentence. `loadReachableVaults(origin)` is that read on its own.

A list problem never rejects the sign-in. A token with under 60 s left, and no bridge, used to make the proof throw `NotSignedInError` while the token stayed held. That failure now keeps the vaults as they were and sets `vaultsProblem` to "Could not read your vault list: your sign-in runs out too soon. Sign in again." A sign-out while the proof is built still throws `NotSignedInError` and stores nothing.

The list is stored only on the access token it was read with. A newer sign-in that replaced the token, or a plain `invalidate()` that dropped it, stores nothing and does not throw. The caller still gets the session this read built. A sign-out still throws `NotSignedInError`.

A trailing slash on `origin` is stripped once, so `loadReachableVaults("https://x.test/")` requests `https://x.test/lws/vaults`.

## Changes in 0.2.3

Patch release, additive only.

- `CheckNameResult` gains optional `suggestion` (the platform's offer when the name is taken) and `requested` (the raw name sent). `checkVaultName` fills both.
- New `normaliseVaultName(raw)`: the platform's rule, including the `user` fallback.
- New `listVaults(origin, { credential, transport? })`: `ListedVault[]` with name, represents, isLandingVault and partOf. The session's own vault list is unchanged.
- New `createNamedVault(origin, { name, represents, parentVault? }, { credential, transport? })`. `represents` is required. One post, no retry.
- New exported error `VaultRequestRefusedError` (`status`, `platformMessage`).
- `createNamedVault` never returns an empty `vaultId`: when a 2xx answer names none (or is not JSON), it reads `listVaults` once and returns the vault whose name is the normalised name, or throws `VaultRequestRefusedError` saying the vault was made but is not in the list yet. It never re-posts.
- `CreatedNamedVault.complete` (true on 201, false on 202: send the same request again to finish it); `vault` is optional and left out when the answer did not carry it; new `sameVaultHost(a, b)`; (corrected in 0.2.5: the segment of `vaultId` is whatever the platform returns, `/vault` on production.)

## Changes in 0.2.4

Patch release, additive only.

A cookieless page has no platform cookie, so the access token and the DPoP key used to die with the page. `SessionCredential` now keeps them in IndexedDB on that page's origin when no `dpopMintUrl` is set: the key as non-extractable CryptoKey objects, the token, its expiry, and the session. `restore()` adopts that record on start-up when the token still has its 60 second guard, and makes no request. Sign-out replaces the record with a signed-out marker. A storage failure leaves the in-memory sign-in working. A page that passes `dpopMintUrl`, `store: false`, or a host-held `key` stores nothing. When `dpopMintUrl` is set, an explicit `store` is ignored and nothing is stored: the page re-mints from the session cookie, as before.

A store call the credential waits for gives up after 400 ms (`STORE_TIMEOUT_MS`). That timeout is a storage failure. The person stays signed in for this page. `restore()` on a timed-out load returns null and does not delete the record, so a later reload can still read it. `signInWithCode`, `adopt`, and `loadReachableVaults` do not wait for the save: they start it and return. `invalidate(true)` starts the signed-out marker put at once and waits at most 400 ms. `authHeaders` does not wait on the store.

`restore()` does not replace a sign-in this credential already holds. If a token is already held when it is called, or a sign-in or `adopt` starts while the load is in flight, it adopts nothing, writes nothing, and clears nothing, and returns the held session (or null when that sign-in has not produced a token yet). A sign-out during `restore()` still wins: the result is null and the slot holds a signed-out marker. That call does not delete a record another tab wrote afterwards. A dead sign-in during that load adopts nothing and does not delete the record.

Only a fresh sign-in (`signInWithCode`, or `adopt` of a new token) may create or replace the record. A tab may change the shared record on its own behalf when that record holds this tab's `publicKeyId` and either exactly its current `renew` credential or an earlier `renewExpiresAt` for that same key and the same family, or, when the record has no `renew`, the same access token. The compare is the server time, in one readwrite transaction. The time orders credentials only inside one family. A later `renewExpiresAt` of that family is left alone. An equal time with a different credential of that family is left alone, except a rotation save may replace the record that holds the credential this tab just presented, whatever its time. Another key, another family, or a credential with no family id is left alone. If the record is missing, or it holds another key or credential, the update writes nothing. Only an explicit sign-out (`invalidate(true)` or `signOut`) replaces the slot with a signed-out marker, whatever was there. That marker holds no credential and no key. Only a fresh sign-in replaces it. That is the person's intent for this app on this device. A credential that `restore()` adopted is in that update-only state. Two tabs can share the record: when one tab signs out, the other's later save does not put the record back, and a reload stays signed out.

`restore()` checks that the stored private key matches the stored public key. It signs a fixed challenge with the private key and verifies that signature with the public key. A mismatch is not a session: `restore()` deletes the record and returns null.

## Changes in 0.2.7

The stays-signed-in renewal (shipped together as one release after 0.2.6; numbered 0.2.7 because main used 0.2.5 and 0.2.6 meanwhile).

Patch release, additive only.

A cookieless sign-in can now last up to 14 days from last use. The access token is still the one verify-code minted. When that token is inside the 60 second guard, or already expired, the client renews it with a separate credential instead of sending the person through the code again. Presenting a credential the server has already replaced, after its one acceptance of the immediately previous credential, ends the whole sign-in. This client sends that same credential once more within 45 seconds of the attempt, measured when the request is about to be sent, and once more after that window. Two tabs must still not both present it.

- `SessionCredentialOptions.renew` defaults to true on a credential that stores. It is ignored, and `renew` / `renewWindowSec` are never sent, when `dpopMintUrl` is set, when `store` is `false`, or when the host passes `key`. `renew: false` turns renewal off.
- `renewWindowSec`, when passed, must be an integer from 300 to 1209600. Anything else throws `TypeError` from the constructor. When it is omitted, the client sends 1209600 (14 days).
- `signInWithCode` then sends `renew: true` and `renewWindowSec` on verify-code. The answer's `renew` and `renewExpiresAt` are kept in memory and on the stored record. The record version stays 1. A record without those fields cannot renew.
- `restore()` on start-up renews when the stored token is inside the guard or expired and `renewExpiresAt` is still in the future. That is the only request `restore()` makes. A live token is still adopted with no request. Do not call `renew()` on every visibility change. `authHeaders` renews when the token is near expiry.
- `authHeaders` renews first in that same guard, when a credential is held, on the path a cookie-bridge re-mint already used.
- `renew()` does it when the app asks. It is not part of start-up and not something to call on every focus.
- One renewal runs at a time on a credential. Across tabs it runs inside `navigator.locks` under the name `gilb-signin-renew:` plus the sign-in origin, when that API exists. Inside the lock the client re-reads the store. If the stored credential for this same key and the same family has an earlier `renewExpiresAt`, it is older. This tab does not adopt it: it writes its current record over that credential and continues with its current credential. If the stored credential of this same family has a later `renewExpiresAt`, another tab already rotated this family. When that token is still outside the 60 second guard, this tab adopts the record and does not call the platform. If that token is inside the guard or expired and the adopted renewal is still in date, this tab renews with the adopted credential before it releases the lock. If that renewal has already expired, the sign-in is over: this tab drops its sign-in and replaces that record with a family-ended marker only when it is still that dead credential. A record that holds another key or credential is left alone, and `authHeaders` throws `NotSignedInError`. A signed-out marker means the person signed out: this tab ends its sign-in and does not write over the marker. A family-ended marker of this tab's family is the same as a 401. A family-ended marker of another family means nothing here: this tab may write its own record over that marker. An empty slot means nothing was written. This tab keeps its sign-in and does not fill it. This tab still writes when the slot holds this same family at an earlier `renewExpiresAt` or the same credential. A load that fails or times out is not an empty record. The rotated credential is stored before the lock is released when the stored record holds this tab's current credential, or the same key with an earlier `renewExpiresAt`. The compare is that time, inside the same transaction. A later time in that same family is left alone. An equal time with a different credential of that family is left alone: it is not overwritten and it is not adopted, except the record that holds the credential this tab just presented. That predecessor is known spent and the rotation save replaces it whatever its time. The compare uses the server's times only. This client does not add a millisecond to a tied time. A stored record of another family, or a credential with no parsable family id, is not adopted and is not written over. This tab renews its own credential. If that family is refused, this tab ends its own in-memory sign-in and writes a family-ended marker only when the stored record is still that same family. It does not present the other credential. A plain `invalidate()` drops the token and leaves this renew running. A `restore()` in that gap can adopt the stored record before the request is sent. The request presents the credential this tab holds after that adopt, not the secret captured when the renew began. If that save returns and the store still holds an earlier credential, this tab tries the save again before it releases the lock, so a stale write that slipped in does not leave the earlier credential stored. The new session stays in memory. On the next renew, a later `renewExpiresAt` of that same family is adopted, and an earlier one is written over with the credential this tab holds. A save that throws or times out is retried in the background after 0.5 s, 2 s, and 5 s, then on every later call, until it lands or the compare refuses it. A refused compare is not a successful save.
- A 401 from renew ends this tab's sign-in: the token and the credential are dropped, `session` is null, and `authHeaders` throws `NotSignedInError`. The stored record becomes a family-ended marker only when it is still the credential that was refused. A record holding another key, another family, or another credential is left alone. `renew()` returns null. A network error, a timeout, or a 5xx keeps the sign-in and throws `RenewalUnavailableError`. The server may already have rotated. It accepts the immediately previous credential once more, within 60 seconds of that rotation. Within 45 seconds of the recorded attempt (`renewAttemptAt`, compared when the request is about to be sent, after the mark is saved), this client presents that same credential once more. After 45 seconds it presents the held credential one last time. A 200 adopts the new token and clears `renewAttemptAt` and `renewGraceUsed`. A 401 ends the sign-in, which is the same end as giving up, and the server's reuse rule ends the family too. A network error, a timeout, or a 5xx on that last try records a new attempt time. The next try within 45 seconds is a grace retry. The client does not stay in a state that throws `RenewalUnavailableError` and sends nothing. If the attempt mark could not be saved, this page still remembers it and does not present that credential again inside the same 45 second window. A reload in that case does not see the mark. It may present the credential, and that presentation can end the sign-in.
- Every store call the renew path waits for gives up after 400 ms (`STORE_TIMEOUT_MS`). The renew request itself gives up after 10 seconds (`RENEW_TIMEOUT_MS`). The lock callback settles within that request bound plus two store bounds. A timeout is a storage failure. `signOut` and `invalidate(true)` do not wait on a renew lock this page is holding: the wait is aborted and the lock is released.
- If the save of the rotated record throws or times out, the new session stays in memory for this page. A save that does not settle is tried once more before the lock is released. A save that throws is tried several times before the lock is released, so a store that recovers is written before another tab presents the previous credential. It is then tried in the background after 0.5 s, 2 s, and 5 s, and then on every later call, until it lands or the compare refuses it. A compare that does not match is not a successful save. The save may replace a record that holds this tab's current credential, the credential this tab just presented, or the same key and the same family with an earlier `renewExpiresAt`. The presented credential is replaced whatever its time. It does not replace a later time, an equal time with any other credential, another family, or another key. An equal server time is not moved: the stored time stays the time the server sent. The retry writes the credential and token this tab holds when it runs, so a plain `invalidate()` is not undone by putting the rejected access token back. Inside the next renew's lock, a stored credential of this family with an earlier `renewExpiresAt` is not adopted: this tab writes its current record over it and continues with its current credential. A stored credential of this family with a later `renewExpiresAt` is adopted when its token is outside the 60 second guard. Another family is left alone. Nothing secret is logged. A reload before that background save lands, within 60 seconds of the rotation, is recovered by the server's one acceptance of the previous credential. After those 60 seconds, the reload can present the previous credential and the sign-in may end. When a renew answer was lost and the previous credential is still what is stored, a reload within 45 seconds presents it once, as the grace retry. After 45 seconds one last try is presented. If the server had rotated, that last try is refused and the sign-in ends.
- With no `navigator.locks`, two tabs can both present the credential. The second answer is 401 and that tab is signed out.
- `signOut(origin)` writes the signed-out marker and clears the in-memory sign-in first, then posts `POST {origin}/base/auth/sign-out` with `Authorization: DPoP <token>` and a `DPoP` proof. The token and the key are kept only for that call. The post waits at most 3 seconds. When no usable token is held and a renewal credential is still in date, that credential and its key are captured, the marker is written, and the in-memory sign-in is cleared before the renew. The renew uses the captured credential (the same 10 second bound) and does not write the rotated record, so the slot does not hold the full record during that wait. The server sign-out uses the fresh token. If that renew fails, the marker is already written and `serverSignedOut` is false. The marker is written even when the server call fails or hangs. A failed or hung server call leaves the server family live until its window ends. The person is signed out on this device. A store slower than 400 ms may land the marker after the server call has already been sent. The result is `{ serverSignedOut }`. Overlapping `signOut` calls join the in-flight sign-out only when no sign-in has started since that sign-out began. A sign-in is `signInWithCode`, `adopt`, a `restore` that adopted a record, or a cookie-bridge re-mint (`authHeaders` reaching `mint` and installing a token). The sign-out records the sign-in generation at its start. While that generation is unchanged, the server is told once and each joined call gets the same result. A call after a sign-in has started waits for the in-flight sign-out to settle, then runs its own sign-out: it writes the marker and posts the server sign-out with the new sign-in's token and key. `invalidate(true)` resolves when the marker write has settled, or after 400 ms. Each marker put waits at most 400 ms, so a put that never settles does not block a later save in this same instance. A put that lands after a fresh sign-in writes that sign-in again.

## Why the slot holds no sign-in

The one slot holds either a sign-in record or a marker. The marker is stored the same way as the record, and it never holds a credential or a key.

A signed-out marker, `{ kind: "signed-out", at }`, is written by an explicit sign-out (`invalidate(true)` or `signOut`). It replaces whatever was there. `at` is the client clock at that sign-out. Any tab that is not in the middle of its own fresh sign-in ends its in-memory sign-in and does not write over that marker. Only a fresh sign-in replaces it. `restore()` on a signed-out marker returns null and leaves the marker where it is. A tab that itself signed out, and then calls `restore()`, also returns null, and it does not delete a record another tab wrote later.

A family-ended marker, `{ kind: "family-ended", family, publicKeyId }`, is written when this tab's own family dies (a renew 401, or a renewal that had already expired), and only when the slot still holds that same family's record. The compare is the same one a delete used, inside one transaction. If the slot holds something else, this tab writes nothing. A family-ended marker of this tab's own family means this sign-in is dead, the same as a 401. A family-ended marker of another family means nothing to this tab. A live tab may write its own record over that marker, and it stays signed in.

An empty slot means nothing was written, or an older version cleared it. It is not a sign-out. A live tab keeps its sign-in. An update does not fill the empty slot. A fresh sign-in still saves unconditionally. During a mixed-version rollout, an old-version tab's sign-out clears the slot. A new-version tab reads that empty slot as no information. That tab stays signed in until its own renewal fails or the person signs out there.

`restore()` adopts a sign-in record, the way it did before. A signed-out marker returns null and the marker stays. A family-ended marker, or an empty slot, returns null. A tab whose own sign-in died, and that did not itself sign out, is a fresh page: it adopts a valid record of any family. It does not clear the slot.

A fresh sign-in in another tab can still end this tab's older family after 60 seconds, because the server accepts the previous credential only once. Two credentials of one family that share a `renewExpiresAt` to the same millisecond stay a tie: this client does not add a millisecond, does not adopt the tie, and does not write over it.

## Stays signed in across a reload

A published app is a third-party page. It gets no platform cookie, so the session bridge cannot re-mint after a reload. On that path `SessionCredential` keeps the sign-in in IndexedDB on the app's own origin.

What is stored: one record in the database `gilb-signin-session`, object store `session`, key `current`. The record is version `1`. It holds the DPoP key pair as CryptoKey objects, the access token, its expiry (`expiresAt`, epoch milliseconds), and the session (`principal`, `vault`, `vaults`, `vaultsProblem`). When verify-code issued a renewal, the record also holds `renew` (the credential `rsi1.<familyId>.<secret>`), `renewExpiresAt` (the ISO date it stops being valid), and `origin` (the sign-in origin, no trailing slash, so a later page knows where to renew). After a renew attempt that may have reached the server, the record also holds `renewAttemptAt` (epoch milliseconds of that attempt). Once the grace retry has been handed to the transport, the record also holds `renewGraceUsed: true`, so a reload inside that 45 second window does not present the credential again. After the window, one last try may. A lost last try clears `renewGraceUsed` and replaces `renewAttemptAt`, and the cycle starts again. The private key is not exported and stays non-extractable. IndexedDB structured-clones the CryptoKey objects. `publicKeyId` is the public key's JWK `x` and `y` joined by `.`. Every successful rotation, and the first issue, sets `renewExpiresAt` to the server's time plus the window. The server rotates one family one at a time, so for one key and one family a later `renewExpiresAt` is a newer credential. The family id is the middle part of `rsi1.<familyId>.<secret>`, parsed once by `familyOf` and carried on the expect. One key can hold two live families: a new sign-in reuses the held key and does not end the older family, so a later time from another family is not a newer credential of this one. An update compares `publicKeyId`, that family, and that server time, inside one transaction. The stored credential's family is parsed in the same callback, and nothing awaits there. The same credential may be updated (a mark, or a dropped access token). An earlier time for that same key and the same family may be replaced. A later time is left alone. An equal time with a different credential of that family is left alone: it is not overwritten and it is not adopted, except the record that holds the credential this tab just presented. That predecessor is known spent and the rotation save replaces it whatever its time. The compare uses the server's times only. This client does not add a millisecond to a tied time. On its own behalf a tab does not write over, clear, or adopt a record of another family, or a credential with no parsable family id. A fresh sign-in still saves unconditionally, which is how a new family takes the store. When the record has no `renew`, the access token is the match. `saveIfCurrent` and `clearIfCurrent` resolve `true` when the write or delete was made and `false` when the compare refused it. `restore()` clears a record whose `publicKeyId` is missing or is not that public key, and only when that record is still the one it read. A record with no `renew` cannot be renewed. A plain `invalidate()` leaves `renew`, `renewExpiresAt`, `origin`, `renewAttemptAt`, and `renewGraceUsed` on the record and clears the access token, when the stored record is that same credential or an earlier `renewExpiresAt` for that key and that family. A later time, another family, or a credential with no family id is left alone. A save of the rotation that is still waiting writes the empty token, not the token that was dropped.

How long: up to the window the app chose at sign-in, at most 14 days from the last successful renewal (`renewWindowSec`, default 1209600). The access token itself is unchanged and still dies on its own expiry. `restore()` returns the session with no request when the token still has more than 60 seconds of life (`EXPIRY_GUARD_MS`). When the token is inside that guard or already expired, and `renewExpiresAt` is still in the future, `restore()` renews instead of clearing. That renew is the only request `restore()` makes. When the record is absent, the version is not 1, the record is malformed, the public key does not match the private key, or the token cannot be used and cannot be renewed, `restore()` clears it and returns null. The pair check signs a fixed challenge with the stored private key and verifies it with the stored public key. The private key is not exported.

`authHeaders` renews on that same guard when a credential is held, then signs the request with the new token. Call `restore()` on start-up. Let `authHeaders` renew near expiry. `renew()` is there when the app explicitly wants a renewal. Do not call it on every visibility change. The proof for `POST {origin}/base/auth/email/renew` carries no access token and no `ath`. The body is `{ renew }`. A 200 replaces the token and the credential and clears `renewAttemptAt` and `renewGraceUsed`. The vault list already held is kept, and `principal` is taken from the answer. A 401 ends this tab's sign-in and replaces that record with a family-ended marker only when it is still that same family and the credential that was refused. A record holding another key, another family, or another credential is left alone. A network error, a timeout, or a 5xx leaves the sign-in in place and throws `RenewalUnavailableError`. The server may already have rotated: it accepts the immediately previous credential once, within 60 seconds. This client sends that credential once more within 45 seconds of `renewAttemptAt`, including after a reload. The 45 seconds are measured when the request is about to be sent, after the attempt mark is saved, so transit still fits under the server's 60 seconds. After 45 seconds the client sends the held credential once more. If the server never saw the earlier attempt, that request renews. If the server did rotate, the answer is 401, the sign-in ends, and the family ends with it. A network error, a timeout, or a 5xx on that last try records a new `renewAttemptAt`, and the next try within 45 seconds is a grace retry. If the mark could not be saved, this page does not send that credential again inside the same 45 second window. A reload does not see the mark, so it may present the credential, and that presentation can end the sign-in.

Two tabs share one record. The renewal runs inside `navigator.locks` under `gilb-signin-renew:` plus the origin when that API exists. The client re-reads the store inside the lock. If the stored credential for this key and this family has an earlier `renewExpiresAt`, this tab does not adopt it: it writes its current record over that credential and continues with its current credential. If the stored credential of this same family has a later `renewExpiresAt`, another tab rotated this family. A stored record of another family, or one whose credential has no parsable family id, is not adopted and is not written over. This tab renews the credential it holds. If that family is refused, this tab ends its own in-memory sign-in and writes a family-ended marker only when the stored record is still that same family, so the other family's record stays. It does not present the other credential. When the later record is this same family, this tab adopts that record when its token is outside the 60 second guard, and does not call the platform. When that token is inside the guard or expired and the renewal is still in date, this tab renews with the adopted credential under the same lock. When that renewal has expired, the sign-in is over: this tab drops its sign-in and replaces that record with a family-ended marker only when it is still that dead credential. A record holding another key or credential is left alone, and the next `authHeaders` throws `NotSignedInError`. A signed-out marker means the person signed out. This tab ends its in-memory sign-in and does not present the credential, and it does not write over the marker. A family-ended marker of another family does not sign this tab out. This tab keeps its sign-in and may write its own record over that marker. An empty slot means nothing was written. The tab stays signed in and does not fill it. During a mixed-version rollout, an old-version tab's sign-out clears the slot. This tab reads that empty slot as no information and stays signed in until its own renewal fails or the person signs out there. A family this tab cannot name is treated the same way: the tab stays signed in. `authHeaders` throws `NotSignedInError` and `renew()` returns null. A load that fails or times out is not an empty record: the sign-in stays, and nothing is presented. The rotated credential is written before the lock is released when the stored record holds this tab's current credential, or the same key and the same family with an earlier `renewExpiresAt`. A later time, an equal time with any credential other than the one this tab just presented, another family, or another key is not overwritten. That presented credential is replaced whatever its time. The order uses the server's times only. If that save throws or times out, this page keeps the new session in memory, does not log the credential, and retries the save in the background after 0.5 s, 2 s, and 5 s, then on every later call, until it lands or the compare refuses it. A refused compare is not a successful save. On the next renew, a stored credential of this family with an earlier `renewExpiresAt` is not adopted: this tab writes its current record over it and continues with its current credential. A later `renewExpiresAt` of this family is adopted instead. Another family is left alone. A reload before the background save lands, within 60 seconds of the rotation, is recovered by the server's one acceptance of the previous credential. After those 60 seconds, the reload can present the previous credential and the sign-in may end. When a renew answer was lost, a reload within 45 seconds can present the stored credential once. After that, one last try is presented, and a refusal ends the sign-in. A sign-out during an in-flight renewal wins: the answer is not stored, and this page does not keep waiting on the lock. With no `navigator.locks`, the two tabs can both present the credential. The platform then ends the sign-in, and the tab whose request arrives second is signed out.

`signOut(origin)` writes a signed-out marker and clears the in-memory sign-in, then posts the sign-out (`POST {origin}/base/auth/sign-out`, DPoP headers, at most 3 seconds) with the token and key it was holding, kept only for that call. When no usable token is held and a renewal is still in date, the renewal credential and the key are captured first. The marker is written and the in-memory sign-in is cleared before the renew. The renew uses that captured credential and does not write the rotated record, so the slot does not hold the full record during the renew wait. The server sign-out then uses the fresh token. If that renew fails, the marker is already written and `serverSignedOut` is false. The marker is written even when the server call fails or never returns. A failed or hung server call leaves the server family live until its window ends. The person is signed out on this device. A store slower than 400 ms may land the marker after the server call has already been sent. `{ serverSignedOut: true }` means the server answered 204. A renew already running on this page is not waited on: sign-out aborts that wait and releases the lock. Overlapping `signOut` calls join the in-flight sign-out only when no sign-in has started since that sign-out began. A sign-in is `signInWithCode`, `adopt`, a `restore` that adopted a record, or a cookie-bridge re-mint (`authHeaders` reaching `mint` and installing a token). The sign-out records the sign-in generation at its start. While that generation is unchanged, the server is told once and each joined call gets the same result. A call after a sign-in has started waits for the in-flight sign-out to settle, then runs its own sign-out: it writes the marker and posts the server sign-out with the new sign-in's token and key. `invalidate(true)` resolves when the marker write has settled, or after 400 ms. Each marker put waits at most 400 ms, so a put that never settles does not block a later save in this same instance. A put that lands after a fresh sign-in writes that sign-in again.

`restore()` is a no-op when this credential is already signed in, or when a sign-in is already on the wire. It does not adopt the loaded record, does not write, and does not clear. The result is the session already held, or null if the sign-in has not returned a token yet. A sign-out during that load still wins.

When this instance's own sign-in has died — a renew 401, an expired renewal, or a dead family — and the person did not sign out on this instance, `restore()` is a fresh page. It loads the store and adopts a valid record of any family, including a newer sign-in another tab saved. An empty or unusable record returns null. This call does not clear the store unconditionally. Until that `restore()`, or a new sign-in, succeeds, `authHeaders` throws `NotSignedInError` and `renew()` returns null. An app that sees that shows its sign-in card and may call `restore()` first: the store may already hold the person's current sign-in from another tab. A death that lands while a `restore()` is already loading adopts nothing from that load and does not clear; call `restore()` again. `restore()` after an explicit sign-out on this instance (`invalidate(true)` or `signOut`) returns null and does not touch the slot. A signed-out marker stays. A record another tab wrote later stays. This call does not adopt that later record.

A fresh sign-in in another tab replaces the stored record. This tab's older family is then not what the store holds. Within 60 seconds of a rotation the server still accepts the previous credential once. After that window, this tab presenting the older credential is the server's reuse rule, and that family ends. The client does not treat the other tab's new sign-in as a sign-out of this one. Two credentials of one family that share a `renewExpiresAt` to the same millisecond are a tie: this client does not add a millisecond, does not adopt the stored tie, and does not write over it, so one of those sign-ins stays only in memory. An empty slot means nothing was written. It does not sign this tab out, and this tab does not fill it. During a mixed-version rollout, an old-version tab's sign-out clears the slot. A new-version tab reads that empty slot as no information and stays signed in until its own renewal fails or the person signs out there. A signed-out marker is the person's sign-out: this tab ends its sign-in and does not write over the marker. A family-ended marker of another family is not this tab's sign-out: this tab may write its own record over that marker.

A store call the credential waits for gives up after 400 ms (`STORE_TIMEOUT_MS`). A timed-out save is a storage failure: the person stays signed in for this page, in memory. A timed-out signed-out marker is a storage failure too: the in-memory sign-in is already over. Each marker wait gives up after 400 ms, so a put that never settles does not block a later save in this same instance. A put that lands after that later save does not keep the slot: this instance writes the held sign-in again. A store slower than 400 ms may land the marker after the server sign-out call has already been sent. A timed-out load makes `restore()` return null and leaves the record where it is, so the next reload can still adopt it. `signInWithCode`, `adopt`, and `loadReachableVaults` start the save and do not wait for it. `invalidate(true)` starts the signed-out marker put immediately and resolves when it has settled, or after 400 ms. `authHeaders` waits on the store only while it is renewing, and those waits are the same 400 ms. The renew request gives up after 10 seconds (`RENEW_TIMEOUT_MS`). The cross-tab lock is released when that work settles, or sooner when `signOut` or `invalidate(true)` aborts it.

The private key cannot be read out as JWK or PKCS8. Any script on the app's origin can still use it, while the page is open or on a later visit, to sign DPoP proofs. The renewal credential is stored beside it: any script on the app's origin can use that credential together with the key, the same way it can use the key alone. An XSS in the app can do that. Sign-out (`signOut(origin)`, or `invalidate(true)`) replaces the slot with a signed-out marker. A later `restore()` then returns null and leaves that marker in place.

A first-party app that passes `dpopMintUrl` stores nothing: the cookie bridge re-mints, as before. An explicit `store` passed together with `dpopMintUrl` is ignored. Nothing is written and `restore()` returns null. `store: false` stores nothing. A host-passed `key` is never stored; the host owns it. Pass `store` to replace the IndexedDB adapter, for tests or for a host that keeps the record itself, only on a credential that does not pass `dpopMintUrl`.

Only the save that follows a fresh sign-in (`signInWithCode`, or `adopt` of a new token) may create the record or replace whatever was there. Later saves from that same credential — a vault-list refresh, a dropped token after a 401, a rotation — are updates. A tab may change the shared record on its own behalf when that record holds this tab's `publicKeyId` and either exactly its current `renew` credential or an earlier `renewExpiresAt` for that same key and the same family, or, when the record has no `renew`, the same access token. It never overwrites a later `renewExpiresAt`, an equal time with any credential other than the one this tab just presented, another family, a credential with no family id, or another key. The rotation save replaces that presented credential whatever its time. The time order uses the server's times only. The compare runs in one readwrite transaction. `saveIfCurrent` and `clearIfCurrent` resolve `true` only when the write or delete was made. If the record is missing, or it holds another key or credential, the update writes nothing. Only an explicit sign-out (`invalidate(true)` or `signOut`) replaces the slot with a signed-out marker, whatever was there. That marker holds no credential and no key. Only a fresh sign-in replaces it. That is the person's intent for this app on this device. A renew 401, an expired renewal, or an adopted record that cannot be used, clears only when the stored record is still that dead credential. An empty slot, including after this tab had stored a record, does not sign this tab out and is not filled by an update. A signed-out marker does: this tab ends its sign-in and does not write over it. Another family's family-ended marker does not sign this tab out: this tab may write its own record over that marker. `restore()` puts the credential into that update-only state. Two open tabs share one record. Tab A signs out and the slot holds a signed-out marker. Tab B, which restored earlier, may later refresh its vault list: that save does not replace the marker. A reload stays signed out. On its next renew, tab B sees the signed-out marker and ends its sign-in without presenting. A family-ended marker of another family does not sign tab B out.

```ts
import { SessionCredential } from "@kaigilb/gilbplatformcode-signin/session";

const session = new SessionCredential({ renewWindowSec: 7 * 24 * 60 * 60 }); // optional; default is 14 days
const restored = await session.restore(); // on start-up, and again after this tab's own sign-in has died. A dead tab may find another tab's current sign-in. Renews only when the token is inside 60 seconds and the credential is still in date.
if (!restored) {
  // show the sign-in card, then:
  await session.signInWithCode(ORIGIN, email, code);
}
// Later requests: authHeaders renews when the token is near expiry.
// Do not call renew() on every visibility change.
await session.signOut(ORIGIN); // the slot holds a signed-out marker, then the server sign-out
```

IndexedDB can fail (it is missing, the quota is full, the browser is in private mode, the open is blocked, or a call does not settle within 400 ms). Sign-in still works in memory. `restore()` returns null. A load that timed out does not delete the record.

Sign-out starts the signed-out marker put before `invalidate(true)` returns when the database is already open, so a page that closes immediately still has that transaction queued. `signOut(origin)` writes that marker and clears the in-memory sign-in before it calls the server. The token and the key are held only for that one call, which waits at most 3 seconds and is best-effort. A page that closes during the server call leaves the signed-out marker in the slot once that write has settled, and a fresh page restores null. A store slower than 400 ms can still be landing that write when the server call is sent. A failed or hung server call leaves the server family live until its window ends. The person is signed out on this device. IndexedDB commits a transaction asynchronously. If the browser discards the document before the commit, the previous record can remain. A save that was already committing can also land, and this credential puts the marker again when that save finishes — which does not run if the page is already gone. The next `restore()` refuses a token inside the 60 second guard when that leftover record has no renewal credential. A leftover record that still holds a live credential can be renewed. That leftover is the browser discarding the marker write. The server sign-out may not have finished.

A plain `invalidate()` (the re-mint after a 401) keeps the in-memory key and drops the stored access token when the stored record is this tab's credential or an earlier `renewExpiresAt` for that key and that family. If another tab has rotated to a later `renewExpiresAt` in that same family, the write does nothing, and this tab adopts the newer record on its next renew. Another family is left as it is. When the write lands, the key stays in the record with an empty token, so the rejected token is not what a reload adopts. A rotation save that is still waiting writes that empty token, not the token `invalidate()` dropped. `renew`, `renewExpiresAt`, `origin`, `renewAttemptAt`, and `renewGraceUsed` stay on the record, with the session, so a reload renews. When the record has no renewal credential, `restore()` sees no usable token, clears the record, and returns null.

## Changes in 0.2.5

Patch release, additive only.

- `listVaults` keeps each vault's entity URI as `entity`. `createNamedVault`'s `parentVault` is that value, not a `vaultId`.
- `checkVaultName` returns the platform's `normalized` and `note` when it sends them, so an app can tell the person their name was changed.
- `checkVaultName.requested` is the platform's `requested` (trimmed) when it sends one, else the caller's input trimmed.
- `listVaults` also returns `partOfEntity`, the parent's entity URI (`partOf["@id"]`), when the platform sends it. `partOf` is unchanged.
- Docs: the segment of the `vaultId` create-named answers is whatever the platform returns (`/vault` on production). The unit never builds or compares a `/base` id; the fallback matches by host.

## Changes in 0.2.6

- A 401 is not always "your sign-in ran out". The platform's `{"error","message"}` body is read: `NotSignedInError` gains `platformSentence`; a 401 whose sentence names a DPoP proof fault is the new `RequestRefusedError` ("The platform refused this request: <sentence>", with `platformSentence`). New exports `isRequestFault`, `platformSentenceOf`, `RequestRefusedError` (from `.` and `./session`). The session mint is the only 401 this unit reads itself; a caller that drops the token on its own 401 should use `isRequestFault` first (`lws-session-bridge` `errorForUnauthorized` does).
- README: `createNamedVault`'s `parentVault` must be a vault the caller minted.
