/**
 * Reading a compact JWT where it comes in: split it and read its fields, each error naming the part that is wrong.
 */
import { b64urlDecode } from "./encoding";
import { JwtError } from "./error";

/** A parsed JWT: its two JSON parts, and what the signature covers. Nothing in it is trusted until it is verified. */
export interface ParsedJwt {
  header: Record<string, unknown>;
  claims: Record<string, unknown>;
  signingInput: string;
  signature: Uint8Array<ArrayBuffer>;
}

/** Whether a parsed JSON value is an object (not a list, not null). */
export const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function jsonPart(segment: string, field: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(b64urlDecode(segment, field)));
  } catch (e) {
    throw new JwtError("bad", `${field} is not JSON`, { cause: e });
  }
  if (!isRecord(value)) throw new JwtError("bad", `${field} is not an object`);
  return value;
}

/**
 * Splits a compact JWT and reads its header and claims. Nothing is trusted yet.
 *
 * @param token the compact JWT
 * @throws JwtError (bad) naming the part that is wrong, or when the header has `crit`: no extension is understood here (RFC 7515 4.1.11)
 */
export function parseJwt(token: string): ParsedJwt {
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((p) => p === "")) throw new JwtError("bad", "token must have three parts");
  const header = jsonPart(parts[0]!, "token header");
  if ("crit" in header) throw new JwtError("bad", "token header: crit is not supported");
  return {
    header,
    claims: jsonPart(parts[1]!, "token claims"),
    signingInput: `${parts[0]}.${parts[1]}`,
    signature: b64urlDecode(parts[2]!, "token signature"),
  };
}

/**
 * A string claim or header member.
 *
 * @param from the object read
 * @param name the member
 * @param where the words used in the error ("token claims")
 * @throws JwtError (bad) naming the member when it is missing, empty or not text
 */
export function textOf(from: Record<string, unknown>, name: string, where: string): string {
  const v = from[name];
  if (typeof v !== "string" || v === "") throw new JwtError("bad", `${where}: ${name} is missing or not text`);
  return v;
}
