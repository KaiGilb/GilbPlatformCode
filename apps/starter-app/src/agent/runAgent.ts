// The app's whole use of its agent: find it by name in the app's AppResource vault, run one turn on the person's own Claude Code.
// The error is always a sentence for the page, never swallowed: the platform's reason when it refuses the pick, the vault's when it does not answer.
import { AppAgentError, agentRefusalOf, findAppAgent, type AppAgentFetch, type ClaudeCodeClient } from "@kaigilb/gilbplatformcode-claude-code-client";

export interface RunAgentOpts {
  client: Pick<ClaudeCodeClient, "sendTurn">;
  /** The person's authenticated fetch (`platformFetch()`). */
  fetch: AppAgentFetch;
  appVault: string;
  name: string;
  text: string;
  /** Aborts when sign-out starts. */
  signal?: AbortSignal;
}

/** What to show for an error: the platform's refusal, the vault's sentence, or the error's own words. */
export function agentErrorText(e: unknown): string {
  const refusal = agentRefusalOf(e);
  if (refusal) return refusal;
  if (e instanceof AppAgentError) return e.message;
  return e instanceof Error && e.message ? e.message : "The agent could not run.";
}

/** Runs the app's agent once. @returns the agent's answer @throws the error `agentErrorText` reads */
export async function runAgent(o: RunAgentOpts): Promise<string> {
  const agentEntry = await findAppAgent({ fetch: o.fetch, appVault: o.appVault, name: o.name, ...(o.signal ? { signal: o.signal } : {}) });
  const reply = await o.client.sendTurn([{ role: "user", content: o.text }], { thread: `agent:${o.name}`, agentEntry, ...(o.signal ? { signal: o.signal } : {}) });
  return reply.content;
}
