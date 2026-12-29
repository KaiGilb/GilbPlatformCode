/**
 * Base64url and SHA-256, in the forms a JWT uses.
 */
import { JwtError } from "./error";

/** The bytes of a text, for hashing and signature checks. */
export const enc = new TextEncoder();

/**
 * Base64url of bytes, no padding.
 *
 * @param bytes the bytes; an empty input gives an empty text
 */
export function b64urlEncode(bytes: ArrayBuffer | Uint8Array): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (const b of u8) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Bytes of a base64url text.
 *
 * @param text the base64url text, without padding
 * @param field the name used in the error
 * @throws JwtError (bad) naming the field when the text is not base64url or cannot be decoded
 */
export function b64urlDecode(text: string, field: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new JwtError("bad", `${field} is not base64url`);
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  let bin: string;
  try {
    bin = atob(b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "="));
  } catch (e) {
    throw new JwtError("bad", `${field} is not base64url`, { cause: e });
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * SHA-256 of a text, as base64url (the form of `ath`).
 *
 * @param text the text to hash, taken as UTF-8
 */
export async function sha256B64u(text: string): Promise<string> {
  return b64urlEncode(await crypto.subtle.digest("SHA-256", enc.encode(text)));
}
