// The Agent section: the app runs its own agent, by name, from its AppResource vault, on the person's own Claude Code.
// This is the whole recipe; copy it into your app (client README, "Run an agent from your app's AppResource vault").
import { useMemo, useState } from "react";
import { bridgeCommands, createClaudeCodeClient } from "@kaigilb/gilbplatformcode-claude-code-client";
import { ClaudeCodeConnect } from "@kaigilb/gilbplatformcode-claude-code-connect";
import "@kaigilb/gilbplatformcode-claude-code-connect/claude-code.css";
import { baseOrigin } from "@kaigilb/gilbplatformcode-base-origin";
import { dpopWriteAuth, invalidateDpop } from "@kaigilb/gilbplatformcode-lws-session-bridge";
import { platformFetch } from "@kaigilb/gilbplatformcode-platform-fetch";
import type { StarterContext } from "@kaigilb/gilbplatformcode-starter-app";
import { SETTINGS } from "../settings";
import { AGENT } from "./agentSettings";
import { AgentPanel } from "./AgentPanel";
import { runAgent } from "./runAgent";

export function AgentSection({ ctx }: { ctx: StarterContext }) {
  // The app's OWN bridge: its own file, port, state folder and label (appId), so it never replaces GilbApp's or another app's.
  const commands = useMemo(
    () => bridgeCommands({ origin: location.origin, basePath: import.meta.env.BASE_URL, allowOrigin: location.origin, appId: SETTINGS.appId }),
    [],
  );
  const client = useMemo(
    () =>
      createClaudeCodeClient({
        principal: ctx.principal,
        platformOrigin: baseOrigin(),
        bridgeUrl: `http://127.0.0.1:${commands.identity.port}`,
        getAuthHeaders: dpopWriteAuth,
        invalidateAuth: invalidateDpop,
        storageNamespace: SETTINGS.appId,
      }),
    [ctx.principal, commands],
  );
  const [connected, setConnected] = useState(() => client.readConnected() !== null);
  const notReady = AGENT.appVault === "" || AGENT.name === "" ? "Set the app's agent vault and the agent's name in src/agent/agentSettings.ts, then load the page again." : null;
  return (
    <AgentPanel
      buttonLabel={AGENT.buttonLabel}
      notReady={notReady}
      connect={connected ? null : <ClaudeCodeConnect client={client} commands={commands} onConnected={() => setConnected(true)} />}
      run={(text) => runAgent({ client, fetch: platformFetch(), appVault: AGENT.appVault, name: AGENT.name, text, signal: ctx.signal })}
    />
  );
}
