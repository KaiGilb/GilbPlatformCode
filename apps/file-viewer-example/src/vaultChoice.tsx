import type { ReactNode } from "react";
import { canReadVault, type VaultListItem } from "@kaigilb/gilbplatformcode-vault-list";

/** The name a person types in ?vault=: the first label of the vault's host. */
export function vaultShortName(vaultId: string): string {
  try {
    return new URL(vaultId).hostname.split(".")[0] ?? vaultId;
  } catch {
    return vaultId;
  }
}

export type VaultChoice =
  | { kind: "chosen"; vault: VaultListItem; name: string }
  | { kind: "none"; asked: string | null; readable: VaultListItem[] };

/** Pick the readable vault the person named by ?vault= (short name or full vaultId). No match shows the chooser. */
export function chooseVault(vaults: readonly VaultListItem[] | null | undefined, search: string): VaultChoice {
  const readable = (vaults ?? []).filter(canReadVault).sort((a, b) => vaultShortName(a.vaultId).localeCompare(vaultShortName(b.vaultId)));
  const asked = new URLSearchParams(search).get("vault")?.trim() || null;
  if (asked) {
    const wanted = asked.toLowerCase();
    const hit = readable.find((v) => v.vaultId === asked) ?? readable.find((v) => vaultShortName(v.vaultId).toLowerCase() === wanted);
    if (hit) return { kind: "chosen", vault: hit, name: vaultShortName(hit.vaultId) };
  }
  return { kind: "none", asked, readable };
}

/** Shows the chosen vault's files, or the chooser. Nothing is read from a vault the person has not chosen. */
export function VaultGate({
  vaults,
  search,
  onSignOut,
  children,
  problem,
}: {
  vaults: readonly VaultListItem[] | null | undefined;
  search: string;
  onSignOut: () => void;
  children: (vault: VaultListItem, name: string) => ReactNode;
  /** Set when the vault list could not be read, or is only partial. */
  problem?: string;
}) {
  const problemLine = problem ? <p role="alert" data-testid="vaults-problem">{problem}</p> : null;
  const choice = chooseVault(vaults, search);
  if (choice.kind === "chosen") return <>{problemLine}{children(choice.vault, choice.name)}</>;
  return (
    <main className="mx-auto max-w-3xl p-4" data-testid="vault-chooser">
      <h1 className="text-xl font-semibold">File viewer</h1>
      {problemLine}
      {choice.asked ? <p role="alert">No readable vault named {choice.asked}.</p> : null}
      <p>Choose the vault to open:</p>
      {choice.readable.length === 0 ? <p>This person has no vault they can read.</p> : null}
      <ul>
        {choice.readable.map((v) => {
          const n = vaultShortName(v.vaultId);
          return (
            <li key={v.vaultId}>
              <a href={`?vault=${encodeURIComponent(n)}`}>{n}</a>
            </li>
          );
        })}
      </ul>
      <button type="button" onClick={onSignOut}>Sign out</button>
    </main>
  );
}
