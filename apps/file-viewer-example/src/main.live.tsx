import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { SignInCard, requestSignInCode, type SignInApp, type SignInAuth } from "@kaigilb/gilbplatformcode-signin";
import "@kaigilb/gilbplatformcode-signin/signin.css";
import { configureLiveApp } from "@kaigilb/gilbplatformcode-lws-session-bridge";
import { listVaultFilesPage } from "@kaigilb/gilbplatformcode-lws-vault-sets";
import { gilbPlatformFileViewHost } from "@kaigilb/gilbplatformcode-file-view-hosts-gilbplatform";
import type { ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import type { VaultListItem } from "@kaigilb/gilbplatformcode-vault-list";
import { App } from "./App";
import { ID_ORIGIN, PLATFORM_ORIGIN } from "./setup";
import { VaultGate } from "./vaultChoice";

// dev:live: units address each vault at its own host (apex base origin); sign-in and the vault list stay on the
// identity host. NOT RUN against a live platform by the coder. See the README, "Not yet proven live".
const { credential } = configureLiveApp({ platformOrigin: PLATFORM_ORIGIN, idOrigin: ID_ORIGIN, systemVaultHosts: [] });

const signInApp: SignInApp = {
  id: "file-viewer-example",
  productName: "File viewer",
  title: "File viewer",
  origin: ID_ORIGIN,
  returnTo: () => window.location.origin,
};

const auth: SignInAuth = {
  requestCode: (email, returnTo) => requestSignInCode(ID_ORIGIN, email, returnTo, "File viewer"),
  verifyCode: async (email, code) => {
    await credential.signInWithCode(ID_ORIGIN, email, code);
    return { needsVaultName: false };
  },
  prepareName: async () => ({ isReturning: true }),
  checkName: async (name) => ({ available: false, reserved: false, name }),
  completeNamedVault: async () => undefined,
};

interface SignedIn {
  vaults: VaultListItem[];
  /** Set when the vault list could not be read, or is only partial. */
  vaultsProblem?: string;
}

async function readSignIn(): Promise<SignedIn> {
  const who = await credential.getSession();
  return { vaults: (who.vaults ?? []) as VaultListItem[], vaultsProblem: who.vaultsProblem };
}

/** The first page of the chosen vault's files, and "Show more files" for the next. */
function VaultFiles({ vault, name, onSignOut }: { vault: VaultListItem; name: string; onSignOut: () => void }) {
  const host = useMemo(() => gilbPlatformFileViewHost(), []);
  const [files, setFiles] = useState<ViewFile[]>([]);
  const [complete, setComplete] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(
    async (offset: number) => {
      try {
        const page = await listVaultFilesPage(vault.vaultId, offset);
        const rows = page.files.map((f): ViewFile => ({ id: f.id, entityUri: f.entityUri, name: f.name ?? "", mediaType: f.mediaType ?? "", byteSize: f.byteSize ?? 0, updatedAt: f.updatedAt, ended: f.ended }));
        setFiles((prev) => (offset === 0 ? rows : [...prev, ...rows]));
        setComplete(page.complete);
        setProblem(null);
      } catch (e) {
        setProblem(`Could not list the files of ${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    [vault.vaultId, name],
  );
  useEffect(() => {
    void load(0);
  }, [load]);
  return <App files={files} host={host} line={`Vault: ${name} (${vault.vaultId})`} problem={problem} onSignOut={onSignOut} onMore={complete ? undefined : () => void load(files.length)} />;
}

function Root() {
  const [signedIn, setSignedIn] = useState<SignedIn | null>(null);
  const [error, setError] = useState<string | null>(null);
  const signOut = () => {
    void credential.invalidate(true);
    setSignedIn(null);
  };
  if (!signedIn) {
    return (
      <>
        <SignInCard app={signInApp} auth={auth} onSignedIn={() => void readSignIn().then(setSignedIn, (e: Error) => setError(e.message))} />
        {error ? <p role="alert">{error}</p> : null}
      </>
    );
  }
  return (
    <VaultGate vaults={signedIn.vaults} problem={signedIn.vaultsProblem} search={window.location.search} onSignOut={signOut}>
      {(vault, name) => <VaultFiles vault={vault} name={name} onSignOut={signOut} />}
    </VaultGate>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
