Needs: platform-jwt, request-htu, worker-db, worker-http

# service-auth

Says who is calling a server, by checking the platform's service token and its DPoP proof on each request.

## What this is

Says who is calling a server, by checking the platform's service token and its DPoP proof on each request.

The server is your own outside service of the platform: a person's app trades its sign-in token for a token for your service (`service-token` does that) and signs each call. This unit checks the token (signature, `typ`, issuer, audience, expiry, scope) and the proof (key bound to the token, method, address, age, token hash, used once) and answers `{ azp, iss, sub }`.

- `serviceAuth({ serviceAddress, issuer, proofWindowS })` gives `check(request, action, { keys, proofs, now })`.
- `check` answers the caller, or `null` when the request has no `Authorization` header at all. It throws `HttpError` 401 for a token or proof that fails a check, and 503 when the service address is not a web address or the platform's keys cannot be read. Any other failure (the database, for one) goes on as it is.
- `proofStore(table)(db)`: the used proofs in a D1 table.

## What this is not

- Not a sign-in. It never sees a password or a code.
- Not an authorisation of the person for a thing: it says who calls and that the token's scope holds the action. Whether this person may change this row is your check.
- Not CORS, not a rate limit, not a router.
- Not yet proven live: the tests use a fake platform. Try it against the live platform before you rely on it.

## How to take it

Package: `@kaigilb/gilbplatformcode-service-auth`

`node scripts/peers.mjs service-auth` prints the line:

```sh
npm install --install-links <path-to-the-library>/units/platform-jwt <path-to-the-library>/units/request-htu <path-to-the-library>/units/worker-db <path-to-the-library>/units/worker-http <path-to-the-library>/units/service-auth
```

Put `install-links=true` in your app's `.npmrc`. The package ships TypeScript source. Have ONE copy of `platform-jwt` and of `worker-http`: with two, `instanceof` fails and a refusal is answered as a 500.

### The table

```sql
CREATE TABLE used_proofs (
  jti TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
```

`expires_at` is in epoch seconds. The table name is yours (lower-case letters and underscores); give the same name to `proofStore`. Each check of a signed request runs two statements: a delete of the expired rows, then an insert.

## Examples

A complete Cloudflare Worker:

```ts
import { KeyCache, platformKeyReader } from "@kaigilb/gilbplatformcode-platform-jwt";
import { proofStore, serviceAuth } from "@kaigilb/gilbplatformcode-service-auth";
import type { Db } from "@kaigilb/gilbplatformcode-worker-db";
import { errorResponse, HttpError, json } from "@kaigilb/gilbplatformcode-worker-http";

interface Env {
  DB: Db; // the D1 binding
  SERVICE_ADDRESS: string; // your registered address, no trailing slash
  ISSUER: string;
  JWKS_URL: string;
  APP_ORIGIN: string; // the app that calls you from a browser
}

const usedProofs = proofStore("used_proofs");

// One per isolate: the key set is held here.
let keys: KeyCache | null = null;
// The Workers runtime rejects `redirect: "error"` and `credentials`, which are the reader's defaults. With "manual" a redirect is
// not followed, and its 3xx answer is not "ok", so it is still refused. With your own options there is no time limit.
const keysOf = (env: Env): KeyCache => (keys ??= new KeyCache(platformKeyReader(env.JWKS_URL, fetch, { redirect: "manual" })));

async function route(request: Request, env: Env): Promise<Response> {
  const check = serviceAuth({ serviceAddress: env.SERVICE_ADDRESS, issuer: env.ISSUER, proofWindowS: 60 });
  const caller = await check(request, "things:write", { keys: keysOf(env), proofs: usedProofs(env.DB), now: Date.now });
  // null means nobody signed the request: refuse it on a route that needs a person
  if (caller === null) throw new HttpError(401, "Sign in first.");
  return json(200, { sub: caller.sub });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors: Record<string, string> = { vary: "Origin" };
    if (request.headers.get("origin") === env.APP_ORIGIN) cors["access-control-allow-origin"] = env.APP_ORIGIN;
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...cors, "access-control-allow-methods": "POST", "access-control-allow-headers": "authorization, dpop, content-type" } });
    }
    let answer: Response;
    try {
      answer = await route(request, env);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error(e);
      answer = errorResponse(e instanceof HttpError ? e : new HttpError(500, "The server failed."));
    }
    for (const [name, value] of Object.entries(cors)) answer.headers.set(name, value);
    return answer;
  },
};
```

## What the host must supply

| Setting or member | What it is |
|---|---|
| `serviceAddress` | your service's registered address: the exact `aud` of a token, without a trailing slash. Empty or not a web address: a request with a token is a 503 |
| `issuer` | the one issuer a token may name. Empty throws at set-up |
| `proofWindowS` | how far a proof's `iat` may be from now, in seconds. The platform allows 60. Zero or less throws |
| `keys` | a `platform-jwt` `KeyCache`, kept between requests |
| `proofs` | `proofStore(table)(db)`, or your own store with the same one method, `use(jti, expiresAtS, nowS)` |
| `table` | the name given to `proofStore`: lower-case letters and underscores, else it throws |
| `now` | the clock in epoch ms |
| `action` | the word the token's scope must hold for this route |

Origins (GilbPlatform production values):

| Setting | The server it must address | Value, and why |
|---|---|---|
| key set address (your `platformKeyReader`) | the platform's identity host; the only server this unit's wiring calls | `https://id.gilb.com/base/auth/jwks.json`: the identity host holds the accounts and signs the tokens |
| `issuer` | compared, never fetched | `https://id.gilb.com/base/auth`: what the identity host writes in `iss` |
| `serviceAddress` | your own server; also the origin a proof is bound to (`htu`) | your registered address. Not the identity host: the call comes to you, so the proof names you |

## Do not

- Do not treat `null` as signed in. It means the request carried no `Authorization` header.
- Do not take the caller from any other header or a body field.
- Do not keep used proofs in memory: a second server instance would accept a replay.
- Do not put it on a public route without a rate limit in front: each token with an unknown kid causes one key read, with no cool-down, before the signature can be checked.
- Do not put it behind a proxy that strips or adds a path: the proof is bound to the origin of `serviceAddress` plus the path of the request this server sees, so the check fails.
- Do not rely on a time limit for the key read when you give the reader your own options, as a Worker must: there is none. For a limit, make the signal inside the reader's `fetcher`, never in its options (see `platform-jwt`'s README).

## Wrong readings

- "`htu` is checked against the request's host." It is not: the host comes from `serviceAddress`, the path from the request. The query is not part of it.
- "The key set is never older than 300 s." A clock set back by less than the set's age keeps it that much longer.
- "A 503 means the service is down." It means the service address is not set up, or the platform's keys cannot be read or used.
- "A replayed request is refused even if the first try failed." Only a request that passed every other check uses up its proof.
- "The window is one minute long." A proof may be 60 s old or 60 s ahead, and its `jti` is kept for two windows after its `iat`.

## Where it came from

surfboard-graphics (local, no GitHub remote), commit `a10bc4eac767678e3020245fbb9c805be1cce4d3`, files `worker/src/service-auth/index.ts` and `index.test.ts`, copied whole by script. The table is the app's migration `worker/migrations/0001_init.sql` (the app names it `dpop_jti`). The wiring the app used: `worker/src/token.ts`.

Named changes: the import lines only. New tests: `src/ported.test.ts`, the cases of `worker/test/auth.test.ts` that call the check, set up with a fake platform and `example.test` addresses. `test/support.ts` is the app's in-memory D1 (`worker/test/d1.ts`) without its migration files, and `signJwt` (`worker/test/support.ts`).
