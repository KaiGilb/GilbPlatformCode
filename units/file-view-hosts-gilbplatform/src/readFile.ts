// A named copy of GilbApp's file read: `downloadFileOutcome` and what it needs from src/lib/base/files.ts and src/lib/base/config.ts
// (source repo KaiGilb/GilbApp, commit e45779dfba74085f10844e122e00acb6f3b41230). The copy is token-equal to the source with comments
// stripped, except the named changes in unit.json: `BASE_ORIGIN` is `baseOrigin()`, `authHeadersFor` is `bearerHeaderFor`, and the
// imports come from the library's platform units. It is a copy, and `file-download-outcome` is left as it is, because that unit is a hub
// and an older cut of this function (no empty-body detail, no streamed bound).
import { vaultOriginOf } from "@kaigilb/gilbplatformcode-vault-origin-rule";
import { baseOrigin } from "@kaigilb/gilbplatformcode-base-origin";
import { NotSignedInError, bearerHeaderFor, dpopReadAuth } from "@kaigilb/gilbplatformcode-lws-session-bridge";
import { serverReasonOrNull } from "@kaigilb/gilbplatformcode-lws-records";
import { FILE_EMPTY_BODY, FILE_TOO_LARGE, type FileFetchOutcome } from "@kaigilb/gilbplatformcode-file-viewer";

// src/lib/base/config.ts lines 688-689
export const FILE_RESOURCE_URL = (id: string, at?: string | null) =>
  `${vaultOriginOf(at)}/files/${id}`;

// src/lib/base/files.ts lines 148-152
/** The Bearer auth header, minted/re-minted through the O.7 bridge (same seam as records).
 * For one request to `url`, through the one credential seam (`bearer.ts` `authHeadersFor`). */
function authHeader(url: string, method: string): Promise<Record<string, string>> {
  return bearerHeaderFor(url, method);
}

// src/lib/base/files.ts lines 419-472 (readAnswer, readBodyWithin, outcomeRank)
/** The bytes of a 2xx answer as an outcome: refused over the bound (on its own length first, then as it is read), a broken read when empty, else typed. */
async function readAnswer(res: Response, url: string, maxBytes: number | undefined): Promise<FileFetchOutcome> {
  // A bounded read (a small mark in a list) refuses a file over the bound on the answer's own length, BEFORE the body is read.
  const declared = Number(res.headers.get("content-length"));
  if (maxBytes !== undefined && Number.isFinite(declared) && declared > maxBytes) {
    void res.body?.cancel?.().catch?.(() => {});
    return { kind: "failed", status: res.status, url, detail: FILE_TOO_LARGE };
  }
  const blob = await readBodyWithin(res, maxBytes);
  if (blob === null) return { kind: "failed", status: res.status, url, detail: FILE_TOO_LARGE };
  // A 200 with no body is a broken read, ⛔ not a report that the vault is empty.
  if (blob.size === 0) return { kind: "failed", status: res.status, url, detail: FILE_EMPTY_BODY };
  if (maxBytes !== undefined && blob.size > maxBytes) return { kind: "failed", status: res.status, url, detail: FILE_TOO_LARGE };
  const ct = (res.headers.get("content-type") || blob.type || "application/octet-stream")
    .split(";")[0]!
    .trim();
  const typed = blob.type === ct ? blob : new Blob([blob], { type: ct || "application/octet-stream" });
  return { kind: "ok", blob: typed, url };
}

/**
 * The answer's bytes as a Blob. With a bound the body is read in pieces and the read stops, and the transfer is cancelled, the moment it
 * passes the bound: an answer with no Content-Length (or a wrong one) cannot fill memory. Null when it passed the bound. No bound: one read, as always.
 */
async function readBodyWithin(res: Response, maxBytes: number | undefined): Promise<Blob | null> {
  if (maxBytes === undefined || !res.body || typeof res.body.getReader !== "function") return res.blob();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      void reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  return new Blob(chunks as BlobPart[], { type: res.headers.get("content-type") ?? "" });
}

/**
 * How much an outcome says about the file, for choosing between the two credential legs: an answer about the FILE itself (too large 7, empty body 6: the vault
 * answered) beats a permission answer (4), which beats an address answer (3), which beats any other HTTP answer (a `failed` with a status, 2: the vault
 * still answered), which beats no answer at all (a `failed` with no status: a network error or a leg that could not start, 1).
 */
function outcomeRank(o: FileFetchOutcome): number {
  if (o.kind === "failed" && o.detail === FILE_TOO_LARGE) return 7;
  if (o.kind === "failed" && o.detail === FILE_EMPTY_BODY) return 6;
  if (o.kind === "forbidden") return 4;
  if (o.kind === "gone" || o.kind === "unaddressed") return 3;
  return o.kind === "failed" && o.status !== null ? 2 : 1;
}

// src/lib/base/files.ts lines 395-413 and 474-552 (downloadFileOutcome)
/**
 * GET /files/<id> — dereference a file's bytes from the vault, reporting WHAT HAPPENED.
 *
 * Tries **DPoP first** (same credential multipod reads use), then plain Bearer (MyNetBase
 * / O.7 floor). Production apex + Host routing made Bearer-only paths fragile; DPoP is
 * what the live vault list already uses successfully. `credentials: "omit"`: the token
 * authenticates — no cookie principal on the streaming surface.
 *
 * @param id the opaque file-entity id (a bare id, or a `/files/<id>` / absolute form)
 * @param at 🔴 the file ENTITY's own fully-qualified URI (`VaultFileRef.entityUri`,
 *   `StoredFile.entityUri`, `VaultFile.entityUri`) — the bytes are fetched at ITS origin.
 *   A vault-targeted upload mints the file entity under the TARGET VAULT's host, so a photo
 *   uploaded into `ann`'s vault is `https://ann…/base/e/<id>` and is served at `ann`'s door
 *   and at no other. Re-addressing it at BASE_ORIGIN is the measured blank-avatar 404
 *   ("Photo is linked but could not be loaded") AND the measured download 404
 *   (the platform origin's `/files/<id>` → 404 while the vault's own host → 200 with
 *   17,308 real PNG bytes, same id, same minute). Pass `null` only when no URI is held —
 *   and a 404 that follows is reported as `unaddressed`, ⛔ not as `gone`.
 */
export async function downloadFileOutcome(id: string, at: string | null, opts: { maxBytes?: number } = {}): Promise<FileFetchOutcome> {
  const cleanId = id.replace(/^\/+/, "").replace(/^files\//i, "").split(/[?#]/)[0];
  // When the caller has no `entityUri` but DID hand us an absolute `/files/<id>` URL, that URL
  // is itself an address the vault named — use its origin rather than falling back to the apex.
  const addressedAt = at ?? (/^https?:\/\//i.test(id) ? id : null);
  if (!cleanId) {
    return { kind: "failed", status: null, url: "", detail: "no file id" };
  }
  const url = FILE_RESOURCE_URL(cleanId, addressedAt);
  // 🔴 THE DISCRIMINATOR. With no entity URI the origin came from `vaultOriginOf(null)` =
  // BASE_ORIGIN — on production the APEX, which holds no vault's files. A 404 from there is
  // evidence about our reach, not about the vault (RuleBaseevidAddressAsContainment).
  // 🔴 THE PREDICATE MUST ASK WHERE WE ACTUALLY WENT, NOT WHETHER AN ARGUMENT WAS PASSED.
  //
  // This read `addressedAt !== null` until QA falsified it (independent QA).
  // That is a NULL CHECK wearing a vault check's clothes: `""`, `"urn:base:unresolved-vault"`, a
  // bare opaque id, a relative path, and an entity URI whose host IS the apex are all non-null
  // and ALL fall back to `BASE_ORIGIN` inside `vaultOriginOf`. Every one of them therefore
  // reached the apex and then reported `gone` — re-manufacturing the exact
  // "no longer in your vault" lie this outcome type exists to end. `VaultFile.entityUri` is
  // assigned unvalidated from the wire (`vaultSets.ts`), so those shapes are reachable, not
  // theoretical.
  //
  // ⇒ Ask the ONE function that already decides the origin. If the door we actually used is
  // the fallback, a 404 is a statement about our reach, ⛔ never about the vault's contents
  // (RuleBaseevidAddressAsContainment). ⛔ Do NOT reintroduce a third "is this an address"
  // predicate beside `vaultOriginOf` — that duplication is what produced this defect.
  const vaultAddressed = addressedAt !== null && vaultOriginOf(addressedAt) !== baseOrigin();
  const notFound = (): FileFetchOutcome =>
    vaultAddressed ? { kind: "gone", url } : { kind: "unaddressed", url };

  const tryOnce = async (headers: Record<string, string>): Promise<FileFetchOutcome> => {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "GET",
        credentials: "omit",
        headers: { ...headers, accept: "*/*" },
      });
    } catch (e) {
      return { kind: "failed", status: null, url, detail: e instanceof Error ? e.message : null };
    }
    if (res.status === 404) return notFound();
    if (res.status === 401 || res.status === 403) return { kind: "forbidden", status: res.status, url };
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { kind: "failed", status: res.status, url, detail: serverReasonOrNull(body) };
    }
    return readAnswer(res, url, opts.maxBytes);
  };

  // DPoP first — multipod path that already reaches the principal's files.
  let first: FileFetchOutcome;
  try {
    first = await tryOnce({ ...(await dpopReadAuth("GET", url)) });
  } catch (e) {
    // DPoP mint failed — Bearer may still work; remember why in case Bearer fails too.
    first = { kind: "failed", status: null, url, detail: e instanceof Error ? e.message : "dpop mint failed" };
  }
  if (first.kind === "ok") return first;
  // Over the bound is an answer about the FILE, not about the credential: the second credential would be told the same.
  if (first.kind === "failed" && first.detail === FILE_TOO_LARGE) return first;

  let second: FileFetchOutcome;
  try {
    second = await tryOnce({ ...(await authHeader(url, "GET")) });
  } catch (e) {
    // Not signed in at all is a permission answer, not an absence answer.
    if (e instanceof NotSignedInError) return { kind: "forbidden", status: 401, url };
    second = { kind: "failed", status: null, url, detail: e instanceof Error ? e.message : null };
  }
  if (second.kind === "ok") return second;

  // Neither credential produced bytes. Report the MORE INFORMATIVE of the two answers rather
  // than the last one. An answer about the FILE (too large, empty body) from either leg beats the other leg's credential or transport
  // failure: the vault answered. A DPoP `gone` next to a Bearer transport blip must not become "failed",
  // and a `forbidden` on either leg must never be downgraded to an absence claim.
  return outcomeRank(first) >= outcomeRank(second) ? first : second;
}
