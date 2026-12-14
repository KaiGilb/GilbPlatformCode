import { StrictMode, useCallback, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { SignInCard, requestSignInCode, type SignInApp, type SignInAuth } from "@kaigilb/gilbplatformcode-signin";
import "@kaigilb/gilbplatformcode-signin/signin.css";
import { configureLiveApp } from "@kaigilb/gilbplatformcode-lws-session-bridge";
import { listVaultFilesPage } from "@kaigilb/gilbplatformcode-lws-vault-sets";
import { gilbPlatformFileViewHost } from "@kaigilb/gilbplatformcode-file-view-hosts-gilbplatform";
import type { ViewFile } from "@kaigilb/gilbplatformcode-file-viewer";
import type { VaultListItem } from "@kaigilb/gilbplatformcode-vault-list";
import { App, LICENCES_PATH } from "./App";
import { OpenSourceLicencesPage } from "@kaigilb/gilbplatformcode-licences-page";
import { ID_ORIGIN, PLATFORM_ORIGIN } from "./setup";
import { VaultGate } from "./vaultChoice";
import { LiveRoot, type SignedIn } from "./LiveRoot";

// dev:live: units address each vault at its own host (apex base origin); sign-in and the vault list stay on the
// identity host. NOT RUN against a live platform by the coder. See the README, "Not yet proven live".
const { credential, ready } = configureLiveApp({ platformOrigin: PLATFORM_ORIGIN, idOrigin: ID_ORIGIN, systemVaultHosts: [] });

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
  return (
    <LiveRoot
      ready={ready}
      path={window.location.pathname}
      licencesPath={LICENCES_PATH}
      licences={
        <div className="mx-auto max-w-3xl p-4">
          <OpenSourceLicencesPage back={<a href="/" data-testid="licences-back">Back to the files</a>} />
        </div>
      }
      readSignIn={readSignIn}
      signOut={() => void credential.invalidate(true)}
      renderSignIn={(onSignedIn) => <SignInCard app={signInApp} auth={auth} onSignedIn={onSignedIn} />}
      renderVaults={(signedIn, signOut) => (
        <VaultGate vaults={signedIn.vaults} problem={signedIn.vaultsProblem} search={window.location.search} onSignOut={signOut}>
          {(vault, name) => <VaultFiles vault={vault} name={name} onSignOut={signOut} />}
        </VaultGate>
      )}
    />
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
