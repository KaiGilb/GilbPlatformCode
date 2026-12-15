// What the person sees: a text box, the button that runs the app's agent, the answer, and the error on the page.
import { useState, type ReactNode } from "react";
import { agentErrorText } from "./runAgent";

export interface AgentPanelProps {
  /** The button's words. */
  buttonLabel: string;
  /** Why nothing can run yet (a setting is empty), or null. Shown instead of the button. */
  notReady: string | null;
  /** The Connect panel while this computer's Claude Code is not connected; null once it is. */
  connect: ReactNode | null;
  /** Runs the agent on the text and returns its answer. */
  run(text: string): Promise<string>;
}

export function AgentPanel({ buttonLabel, notReady, connect, run }: AgentPanelProps) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState("");
  const [error, setError] = useState("");

  if (notReady) {
    return (
      <div className="app-home" data-testid="agent-not-ready">
        <h1>Your agent</h1>
        <p>{notReady}</p>
      </div>
    );
  }
  if (connect) {
    return (
      <div className="app-home" data-testid="agent-connect">
        <h1>Your agent</h1>
        <p>The agent runs on your own computer, in your own Claude Code. Connect it first.</p>
        {connect}
      </div>
    );
  }
  const go = async () => {
    setBusy(true);
    setError("");
    setAnswer("");
    try {
      setAnswer(await run(text));
    } catch (e) {
      setError(agentErrorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="app-home" data-testid="agent-panel">
      <h1>Your agent</h1>
      <p>The agent's text is sent to your own Claude Code, on your own computer.</p>
      <textarea aria-label="Your message" value={text} onChange={(e) => setText(e.target.value)} rows={4} />
      <p>
        <button type="button" disabled={busy || text.trim() === ""} onClick={() => void go()}>
          {busy ? "Running..." : buttonLabel}
        </button>
      </p>
      {error ? (
        <p role="alert" data-testid="agent-error">
          {error}
        </p>
      ) : null}
      {answer ? <p data-testid="agent-answer">{answer}</p> : null}
    </div>
  );
}
