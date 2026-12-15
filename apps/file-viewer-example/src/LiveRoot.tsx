import { useEffect, useState, type ReactNode } from "react";
import type { VaultListItem } from "@kaigilb/gilbplatformcode-vault-list";

export interface SignedIn {
  vaults: VaultListItem[];
  /** Set when the vault list could not be read, or is only partial. */
  vaultsProblem?: string;
}

export interface LiveRootProps {
  /** The credential's one restore (`configureLiveApp().ready`): a session, or null, or a rejection for "nothing usable stored". */
  ready: Promise<unknown>;
  readSignIn: () => Promise<SignedIn>;
  signOut: () => void;
  /** The sign-in card; `onSignedIn` is called when the person has signed in. */
  renderSignIn: (onSignedIn: () => void) => ReactNode;
  renderVaults: (signedIn: SignedIn, signOut: () => void) => ReactNode;
  /** The address bar's path. At `licencesPath` the `licences` page shows, with no sign-in. */
  path?: string;
  licencesPath?: string;
  licences?: ReactNode;
}

/** Waits for the stored sign-in, then shows the vaults, or the sign-in card. */
export function LiveRoot({ ready, readSignIn, signOut, renderSignIn, renderVaults, path, licencesPath, licences }: LiveRootProps) {
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const read = () => readSignIn().then(setSignedIn, (e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  useEffect(() => {
    let cancelled = false;
    ready.then(
      (session) => {
        if (cancelled) return;
        if (!session) return setChecking(false);
        readSignIn().then(
          (s) => {
            if (cancelled) return;
            setSignedIn(s);
            setChecking(false);
          },
          (e: unknown) => {
            if (cancelled) return;
            setError(e instanceof Error ? e.message : String(e));
            setChecking(false);
          },
        );
      },
      () => {
        if (!cancelled) setChecking(false);
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  const out = () => {
    signOut();
    setSignedIn(null);
  };
  if (licences && licencesPath && path !== undefined && path.replace(/\/+$/, "") === licencesPath) return <>{licences}</>;
  if (checking) return <p data-testid="signin-checking">Checking your sign-in…</p>;
  if (!signedIn) {
    return (
      <>
        {renderSignIn(() => void read())}
        {error ? <p role="alert">{error}</p> : null}
      </>
    );
  }
  return <>{renderVaults(signedIn, out)}</>;
}
