/**
 * The one place that checks a JWT signed by the platform: split it, read its fields, and check alg, typ, kid, signature, iss and exp
 * against the platform's own keys. Also holds the RFC 7638 thumbprint and the base64url helpers. The caller passes in the issuer and the
 * key set address.
 *
 * Decision: the library unit that reads `sub` does not check a signature, and the sign-in unit only signs; these checks are therefore code
 * of their own, shared so a server and a page never hold two copies of them.
 */
export { b64urlEncode, sha256B64u } from "./encoding";
export { JwtError } from "./error";
export { KeyCache, platformKeyReader, type FetchKeys, type PlatformKey } from "./keySet";
export { parseJwt, textOf, type ParsedJwt } from "./parse";
export { jwkThumbprint, signatureValid } from "./signature";
export { verifyPlatformJwt } from "./verify";
