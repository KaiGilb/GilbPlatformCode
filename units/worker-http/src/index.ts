/**
 * Small HTTP helpers of a Worker: the one error type a handler throws, the JSON answers, and the reading of a request body's fields.
 *
 * Decision: every error answer is `{"error":"<text>"}` and nothing else, so a caller never reads a stack, a key or an address from it.
 * Gotcha: everything in a body is untrusted. A body that cannot be read is a 400; nothing is joined into SQL, a URL or HTML.
 */

/**
 * A refusal with its HTTP status. The message is sent to the caller, so it must never hold a token, an IP address or a person's address.
 * `rule` names the limit that refused, for a host that counts its 409 and 429 refusals (never the IP or an id); null when not given.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly headers: Record<string, string>;
  readonly rule: string | null;
  constructor(status: number, message: string, extra: { headers?: Record<string, string>; rule?: string; cause?: unknown } = {}) {
    super(message, extra.cause === undefined ? undefined : { cause: extra.cause });
    this.name = "HttpError";
    this.status = status;
    this.headers = extra.headers ?? {};
    this.rule = extra.rule ?? null;
  }
}

/**
 * A JSON answer with `content-type: application/json`.
 *
 * @param status the HTTP status
 * @param body the value to send
 */
export function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/**
 * The error answer for a refusal: its status, `{"error": message}` and its headers.
 *
 * @param e the refusal
 */
export function errorResponse(e: HttpError): Response {
  const res = json(e.status, { error: e.message });
  for (const [k, v] of Object.entries(e.headers)) res.headers.set(k, v);
  return res;
}

/**
 * Waits for a read and turns its HttpError 404 into null; every other failure goes on.
 *
 * @param read the read that may answer 404
 */
export async function ifFound<T>(read: Promise<T>): Promise<T | null> {
  return read.catch((e: unknown) => {
    if (e instanceof HttpError && e.status === 404) return null;
    throw e;
  });
}

/** Reads one named field of a parsed body; undefined when the body is not an object or has no such field. */
export type FieldReader = (name: string) => unknown;

/**
 * The fields of a JSON body. The body can be read once only.
 *
 * @param request the request
 * @throws HttpError 400 when the body is not JSON
 */
export async function jsonFields(request: Request): Promise<FieldReader> {
  const body: unknown = await request.json().catch((e: unknown) => {
    throw new HttpError(400, "The body must be JSON.", { cause: e });
  });
  return (name) => (typeof body === "object" && body !== null ? Object.entries(body).find(([k]) => k === name)?.[1] : undefined);
}

/**
 * The fields of a JSON body or of a form body (urlencoded or multipart), by the request's content type.
 *
 * @param request the request
 * @throws HttpError 400 when the body can not be read as its content type says
 */
export async function bodyFields(request: Request): Promise<FieldReader> {
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    const form = await request.formData().catch((e: unknown) => {
      throw new HttpError(400, "The body must be JSON or a form.", { cause: e });
    });
    return (name) => form.get(name) ?? undefined;
  }
  return jsonFields(request);
}
