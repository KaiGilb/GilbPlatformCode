# worker-http

The one error a server handler throws with its HTTP status, the JSON answers for it, and the reading of a request body's fields.

## What this is

The one error a server handler throws with its HTTP status, the JSON answers for it, and the reading of a request body's fields.

Written for a Cloudflare Worker; it uses only `Request`, `Response` and `FormData`.

- `new HttpError(status, message, { headers?, rule?, cause? })`: a refusal. The message is sent to the caller.
- `json(status, body)`: a JSON answer. `errorResponse(error)`: `{"error": message}` with the status and headers.
- `ifFound(read)`: a 404 `HttpError` becomes `null`; every other failure goes on.
- `jsonFields(request)` and `bodyFields(request)`: a reader of one named field of a JSON body, or of a JSON or form body.

## What this is not

- Not a router, not CORS, not a client of another server. Reading the sentence of a refusal you received is `server-error`'s job.
- Not a schema check. A field is `unknown`; check it yourself.

## How to take it

Package: `@kaigilb/gilbplatformcode-worker-http`

```sh
npm install --install-links <path-to-the-library>/units/worker-http
```

The package ships TypeScript source (`src/`). No runtime dependency. An app must have ONE copy: with two, `instanceof HttpError` fails across them and a 401 is answered as a 500.

## Examples

```ts
import { bodyFields, errorResponse, HttpError, json } from "@kaigilb/gilbplatformcode-worker-http";

export async function handle(request: Request): Promise<Response> {
  try {
    const field = await bodyFields(request);
    const name = field("name");
    if (typeof name !== "string" || name === "") throw new HttpError(400, "name is missing.");
    return json(201, { name });
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e);
    console.error(e);
    return errorResponse(new HttpError(500, "The server failed."));
  }
}
```

## What the host must supply

Nothing. No setting, no origin.

## Do not

- Do not put a token, an IP address or a person's address in an `HttpError` message: it is sent to the caller.
- Do not join a body field into SQL, a URL or HTML. Everything in a body is untrusted.
- Do not read the body twice: it can be read once only.

## Wrong readings

- "`bodyFields` limits the size of a body." It does not. Put a limit in front.
- "`errorResponse` hides the cause by cleaning the message." It sends the message as it is; only the cause is left out.

## Where it came from

surfboard-graphics (local, no GitHub remote), commit `a10bc4eac767678e3020245fbb9c805be1cce4d3`, files `worker/src/http/index.ts` and `index.test.ts`, copied whole by script.

Named changes to the source file: none. New test: `src/pins.test.ts`.
