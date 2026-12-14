// A named copy of GilbApp's `downloadFileToDisk` (src/lib/base/fileHooks.ts lines 425-460, commit e45779dfba74085f10844e122e00acb6f3b41230),
// token-equal to the source with comments stripped. It reads the file without a bound and saves it by clicking a link.
import type { FileFetchOutcome } from "@kaigilb/gilbplatformcode-file-viewer";
import { downloadFileOutcome } from "./readFile";

/** Fetch a file's bytes from the vault and save them to disk (a user-gesture download).
 *
 * ⛔ Returns the OUTCOME, not a boolean. The boolean form forced every caller to
 * turn "not true" into a sentence, and all three of them chose *"no longer in your vault"* —
 * a claim about the vault's contents made from an unread failure. The caller now renders
 * `fileFetchMessage(outcome)` and cannot invent an absence
 * (RuleBaseevidStateRowNotExistence).
 *
 * An ENDED file still serves its bytes (ending retracts nothing), so this works from the
 * trashcan too. */
export async function downloadFileToDisk(
  id: string,
  name: string,
  /** 🔴 the file entity's own URI (`VaultFile.entityUri`), so the bytes come from
   *  the vault that HOLDS them. Omitting it addresses `vaultOriginOf(null)` = BASE_ORIGIN = the
   *  production APEX, which holds no vault's files and 404s every id (measured 0/40 at the apex
   *  vs 40/40 at the vault door, 2026-09-05). `null` only when the caller genuinely holds no
   *  URI — and then a 404 is reported `unaddressed`, never `gone`. */
  at: string | null = null,
): Promise<FileFetchOutcome> {
  const outcome = await downloadFileOutcome(id, at);
  if (outcome.kind !== "ok") return outcome;
  const url = URL.createObjectURL(outcome.blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  } finally {
    // Revoke on the next tick so the click's navigation has grabbed the URL first.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return outcome;
}
