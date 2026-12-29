/**
 * The one error of the JWT checks, with its two kinds, so a caller can tell the sender's fault from the key set's.
 */

/**
 * Why a JWT was refused. `kind` is `bad` for the sender's token and `keys` for a key set that could not be read (not the sender's fault).
 * Pass the kind, a message that never holds the token, and the cause when there is one.
 */
export class JwtError extends Error {
  readonly kind: "bad" | "keys";
  constructor(kind: "bad" | "keys", message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "JwtError";
    this.kind = kind;
  }
}
