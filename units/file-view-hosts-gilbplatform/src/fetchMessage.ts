// A named copy of GilbApp's `fileFetchMessage` (src/lib/base/files.ts lines 368-393, commit e45779dfba74085f10844e122e00acb6f3b41230),
// token-equal to the source with comments stripped. The library's `file-words` version differs: it has no empty-body sentence and
// writes "this file" at the start of a sentence where the source writes it inside one.
import { FILE_EMPTY_BODY, type FileFetchOutcome } from "@kaigilb/gilbplatformcode-file-viewer";

/**
 * A user-facing sentence for an outcome, in ONE place so the three download surfaces cannot
 * drift back into three different guesses. ⛔ Only `gone` may say the file left the vault.
 */
export function fileFetchMessage(outcome: FileFetchOutcome, name?: string | null): string {
  // A name is quoted wherever it falls; with no name the words are "This file" at the start of a sentence and "this file" inside one.
  const subject = name ? `"${name}"` : "This file";
  const inside = name ? `"${name}"` : "this file";
  switch (outcome.kind) {
    case "ok":
      return `${subject} downloaded.`;
    case "gone":
      return `${subject} is no longer in your vault.`;
    case "unaddressed":
      // We do not know which vault holds it, so we may not say it is absent.
      return `Couldn't tell which vault holds ${inside} — nothing was read, so its bytes may still be there.`;
    case "forbidden":
      // ⛔ NEVER "no longer in your vault": a denial is not an absence.
      return `You're not allowed to read ${inside} right now (${outcome.status}). Sign in, or ask the vault's owner for access.`;
    case "failed":
      if (outcome.detail === FILE_EMPTY_BODY) return `Couldn't download ${inside} — the vault sent no bytes.`;
      return outcome.status === null
        ? `Couldn't reach the vault to download ${inside} — check your connection and try again.`
        : `Couldn't download ${inside} — the vault answered ${outcome.status}.`;
  }
}
