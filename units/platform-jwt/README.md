# platform-jwt

Checks a JWT signed by the platform against the platform's own keys: ES256, typ, kid, signature, issuer and expiry.

## What this is

Checks a JWT signed by the platform against the platform's own keys: ES256, typ, kid, signature, issuer and expiry.

It also reads and holds the platform's key set, computes the RFC 7638 thumbprint of an EC P-256 key, checks an ES256 signature, and holds the base64url and SHA-256 helpers. It runs in a browser and on a server: it needs Web Crypto and `fetch`.

- `verifyPlatformJwt(token, { typ, issuer, cache, now? })`: the parsed JWT, or a `JwtError`.
- `platformKeyReader(address, fetcher?, init?)`: a function that reads the key set at `address`.
- `new KeyCache(read, now?)`: holds the set for at most 300 s by its clock; `keyFor(kid)` reads it again once for an unknown kid.
- `parseJwt`, `textOf`, `signatureValid`, `jwkThumbprint`, `b64urlEncode`, `sha256B64u`.
- `JwtError`: `kind` is `"bad"` (the token) or `"keys"` (the key set could not be read or used).

## What this is not

- Not a check of `aud`, `scope`, `sub` or anything else the caller must decide.
- Not a DPoP proof check. `service-auth` does that.
- Not a signer. It signs nothing.
- Not a check for any issuer's tokens in general: ES256 and EC P-256 keys only, and a `crit` header is always refused.

## How to take it

Package: `@kaigilb/gilbplatformcode-platform-jwt`

```sh
npm install --install-links <path-to-the-library>/units/platform-jwt
```

The package ships TypeScript source (`src/`); your bundler compiles it. No runtime dependency. An app must have ONE copy: a second copy has its own `JwtError` class and `KeyCache` type, so `instanceof JwtError` fails across the two and a unit that was handed the other copy's `KeyCache` does not type-check.

## Examples

```ts
import { KeyCache, platformKeyReader, verifyPlatformJwt } from "@kaigilb/gilbplatformcode-platform-jwt";

// Once, at module level: the set is held here.
const keys = new KeyCache(platformKeyReader("https://id.example.test/auth/jwks.json"));

export async function read(token: string) {
  const { claims } = await verifyPlatformJwt(token, { typ: "at+jwt", issuer: "https://id.example.test/auth", cache: keys });
  return claims; // aud and scope are still yours to check
}
```

On a Cloudflare Worker give the reader its own options, `platformKeyReader(address, fetch, { redirect: "manual" })`. The reason is in `service-auth`'s README.

## What the host must supply

| Setting | What it is | The server it must address | GilbPlatform production, and why |
|---|---|---|---|
| `address` (of `platformKeyReader`) | the key set | the platform's identity host | `https://id.gilb.com/base/auth/jwks.json`: the identity host holds the accounts and signs, so only its keys count |
| `issuer` | the exact `iss` of a token; compared, never fetched | none | `https://id.gilb.com/base/auth`: the value the identity host writes in its tokens |
| `typ` | the required `typ` header | none | per kind of token, for example `at+jwt` |
| `cache` | the `KeyCache` made from the reader, kept between calls | none | one per page or server instance |
| `fetcher`, `init` | optional: the fetch of `platformKeyReader` and its options | none | a Cloudflare Worker passes `{ redirect: "manual" }` |
| `now` | optional: the clock in epoch ms, of `KeyCache` and `verifyPlatformJwt` | none | the real clock |

The address is never taken from a token (`jku`, `x5u` are not read).

## Do not

- Do not take the key set address or the issuer from the token or from a request.
- Do not make a new `KeyCache` for each call: nothing is held then, and every check reads the keys.
- Do not treat the parsed result of `parseJwt` as trusted. Only `verifyPlatformJwt` checks it.
- Do not put it on a public route without a rate limit in front: each token with an unknown kid causes one key read, and there is no cool-down.
- Do not pass your own `init` to `platformKeyReader` and expect a time limit: with your own options there is none. Never put a timeout signal in `init`: `init` is one object passed to every read, and a signal that has timed out stays aborted, so every later read fails. For a time limit, make the signal inside the `fetcher`: `(url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15_000) })`.

## Wrong readings

- "The key set is never held longer than 300 s." It is held longer when the local clock is set back by less than the set's age: the set is kept that much longer. A clock set back to before the read reads it again.
- "An unknown kid floods the platform only once." No. Each call with an unknown kid reads the set once; a thousand calls read it a thousand times.
- "Calls at the same moment share one read." They do not: the Cloudflare Workers runtime does not let one request wait on I/O another request started.
- "A `keys` error means the token is bad." It means the key set could not be read or used; answer it as the server's trouble, not the sender's.

## Where it came from

surfboard-graphics (local, no GitHub remote), commit `a10bc4eac767678e3020245fbb9c805be1cce4d3`, folder `shared/platform-jwt/`: the seven source files and two test files, copied whole by script.

Named changes to the source files: none. New tests: `src/ported.test.ts` (from `worker/test/platformJwt.test.ts`, its two checks of the shared reader and verifier set up with `example.test` addresses, and one test of overlapping reads) and `src/pins.test.ts`.
