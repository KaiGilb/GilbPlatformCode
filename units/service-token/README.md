Needs: platform-jwt, signin

# service-token

Signs a signed-in person's calls to an outside service, with a token the platform trades for that one service.

## What this is

Signs a signed-in person's calls to an outside service, with a token the platform trades for that one service.

For each call it checks the address is under the service's, looks the service up in the platform's signed answer, trades the sign-in token for a token for that service, and gives the two headers of the request: `Authorization: DPoP <service token>` and a proof. The token is held until 30 s before it ends, at most 300 s by the device's clock (see "Wrong readings" for a clock set back), and only for the sign-in it was traded from.

- `serviceSigner(source, settings)` gives `sign(method, url)`, which answers the headers.
- `sessionProofSource(credential)`: the `source` made from `signin`'s `SessionCredential`.
- `TOKEN_GUARD_MS`, and the types `ProofSource`, `ServiceSettings`, `SignHeaders`.

## What this is not

- Not a sign-in. The person signs in with `signin`.
- Not a fetch. It gives headers; you make the request.
- Not the server's check. That is `service-auth`.
- Not for calls to the platform's own vaults: those are signed with the sign-in token.
- Not yet proven live: the tests use a fake platform. Try it against the live platform before you rely on it.

## How to take it

Package: `@kaigilb/gilbplatformcode-service-token`

`node scripts/peers.mjs service-token` prints the line:

```sh
npm install --install-links react@^19.0.0 <path-to-the-library>/units/platform-jwt <path-to-the-library>/units/signin <path-to-the-library>/units/service-token
```

Put `install-links=true` in your app's `.npmrc`. The package ships TypeScript source. `signin` must be 0.2.16 or later (`proofWithoutToken`, `proofHeadersFor`). Have ONE copy of `platform-jwt` and of `signin`. Its `tsconfig.json` leaves out `noUncheckedIndexedAccess`, because a type check reads `signin`'s source, which does not pass it.

Where the app has a content security policy, `connect-src` must allow the identity host and the service's address.

## Examples

```ts
import { KeyCache, platformKeyReader } from "@kaigilb/gilbplatformcode-platform-jwt";
import { serviceSigner, sessionProofSource, type SignHeaders } from "@kaigilb/gilbplatformcode-service-token";
import type { SessionCredential } from "@kaigilb/gilbplatformcode-signin/session";

export interface Settings {
  idOrigin: string; // the identity host, no trailing slash
  issuer: string;
  jwksUrl: string;
  serviceId: string; // given when the service is registered
  serviceAddress: string; // the address you expect the platform to name
}

/** Your error class: the screens see a refusal with its status and sentence. */
export class Refused extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

/** Make this ONCE for each credential and keep it: the service token is held inside. */
export function signerOf(settings: Settings, credential: SessionCredential): SignHeaders {
  return serviceSigner(sessionProofSource(credential), {
    idOrigin: settings.idOrigin,
    issuer: settings.issuer,
    serviceId: settings.serviceId,
    address: settings.serviceAddress,
    keys: new KeyCache(platformKeyReader(settings.jwksUrl)),
    errors: {
      refused: (status, message) => new Refused(status, message),
      tradeRefused: (said, status) => new Refused(status, typeof said === "string" && said ? said : `The sign-in trade was refused (HTTP ${status}).`),
    },
    sentences: {
      noService: "The sign-in service's answer names no service. Nothing was sent.",
      otherService: "The sign-in service named another service. Nothing was sent.",
      otherAddress: "The service's address is not the one this app expects. Nothing was sent.",
      lookupFailed: (status) => `The sign-in service could not name the service (HTTP ${status}). Nothing was sent.`,
      tradeIncomplete: "The sign-in trade's answer has no access_token or expires_in. Nothing was sent.",
      otherUrl: "The address of this call is not the service's. Nothing was sent.",
      signInChanged: "The sign-in changed while this call was waiting. Nothing was sent. Try again.",
    },
  });
}

export async function createThing(sign: SignHeaders, serviceAddress: string, name: string): Promise<void> {
  const url = `${serviceAddress}/things`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...(await sign("POST", url)) },
    body: JSON.stringify({ name }),
    credentials: "omit",
    redirect: "error",
  });
  if (!res.ok) throw new Refused(res.status, `The service refused the request (HTTP ${res.status}).`);
}
```

## What the host must supply

| Setting or member | What it is |
|---|---|
| `source` | `sessionProofSource(credential)`, or your own `ProofSource` |
| `idOrigin` | the identity origin, no trailing slash |
| `issuer` | the issuer exactly as the platform writes it in its signed answers |
| `serviceId` | the service's id at the platform. It is what the token is traded for, never the address |
| `address` | the service's address you expect. If the platform names another, nothing is sent |
| `keys` | a `platform-jwt` `KeyCache` |
| `errors.refused`, `errors.tradeRefused` | make your error for a refusal |
| `sentences.noService`, `otherService`, `otherAddress`, `lookupFailed`, `tradeIncomplete`, `otherUrl`, `signInChanged` | every sentence a person reads: the unit has none of its own |
| `fetcher`, `now` | optional, for a test |

A missing setting throws at set-up and names it.

Origins (GilbPlatform production values):

| Setting | The server it must address | Value, and why |
|---|---|---|
| `idOrigin` | the identity host: it answers `GET /base/service/<id>` and `POST /base/oauth/token` | `https://id.gilb.com`: codes and accounts live there, so only it can trade a sign-in token |
| `issuer` | compared, never fetched | `https://id.gilb.com/base/auth`: what the identity host writes in `iss` |
| key set address (your `platformKeyReader`) | the identity host | `https://id.gilb.com/base/auth/jwks.json`: the keys that sign the lookup's answer |
| `address` | your service; its calls' proofs are bound to this address | your service's registered address |

## Do not

- Do not make a new signer for each call: every call would then look up and trade again.
- Do not hold the headers: a proof is used once.
- Do not take `address` from the platform's answer. Set it yourself; the unit compares.
- Do not sign a call to another address: it is refused before anything is signed.

## Wrong readings

- "A call that waited is sent as whoever is signed in now." No. A call carries the token of the person it started under, and it is refused when the sign-in changed while it waited.
- "Only a change of person refuses it." No. A renewed sign-in token is also a change: a call that was waiting then is refused and must be made again.
- "Every change is caught." A change that comes during the very last check is not refused.
- "A token is never used after 300 s." It is when the local clock is set back by less than the token's age: it is kept that much longer. The service still refuses it by its own clock. The key set in `platform-jwt` behaves the same way.
- "Every failure is my error class." A lookup answer that fails a check, or unreadable keys, give a `JwtError`; a signed-out credential gives `signin`'s error; a lookup or trade over 15 s gives a `TimeoutError`; a network failure goes on as it is.
- "This has run against the platform." Its tests use a fake platform. The shape of the lookup's answer and a trade with a proof that has no `ath` are not proven by them.

## Where it came from

surfboard-graphics (local, no GitHub remote), commit `a10bc4eac767678e3020245fbb9c805be1cce4d3`, files `app/src/service-token/index.ts` and `index.test.ts`, copied whole by script. The wiring the app used: `app/src/writes/signer.ts` and `app/src/writes/live.ts`.

Named changes: the import lines, and in `index.test.ts` two test sentences say "service" instead of naming the app's server. New tests: `src/trade.test.ts`, the signed-in trade cases of `app/test/writes.test.ts` copied by script and set up with `example.test` addresses, and one test that the trade sends the token the call started under.
