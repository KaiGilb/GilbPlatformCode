/**
 * Connect, Grok setup. The client is a real one with the methods under test replaced.
 * The screens follow Codex. Grok is the person's own subscription, never an API key.
 */
import { describe, expect, test, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  bridgeCommands,
  CLAUDE_CODE_PROVIDER,
  createClaudeCodeClient,
  type BridgeEngine,
  type ClaudeCodeClient,
  type ClaudeCodeReadback,
} from "@kaigilb/gilbplatformcode-claude-code-client";
import { GROK_INSTALL_UNIX, GROK_LOGIN_UNIX } from "./ClaudeCodeConnect";
import { ClaudeCodeConnect, ClaudeCodeRelayButton } from "./index";

const commands = bridgeCommands({ origin: "https://app.example.com", basePath: "/", allowOrigin: "https://app.example.com" });
const READBACK: ClaudeCodeReadback = { provider: CLAUDE_CODE_PROVIDER, connected: true, connected_at: 9 };

function baseClient(): ClaudeCodeClient {
  return createClaudeCodeClient({
    principal: "https://p.example/base",
    platformOrigin: "https://platform.example",
    bridgeUrl: "http://127.0.0.1:47821",
    getAuthHeaders: async () => ({}),
  });
}

function grokEngine(over: Partial<BridgeEngine> = {}): BridgeEngine {
  return {
    id: "grok",
    name: "Grok",
    installed: true,
    version: "5.0.0",
    supported: true,
    account: "grok",
    ready: true,
    billing: "grok-subscription",
    models: [{ id: "grok-4", label: "Grok 4", default: true, efforts: ["low", "high"] }],
    efforts: ["low", "medium", "high", "xhigh", "max"],
    codeTurns: false,
    images: false,
    delegateCoding: false,
    approvals: ["session"],
    ...over,
  };
}

function hello(engines?: BridgeEngine[]): Awaited<ReturnType<ClaudeCodeClient["bridgeInfo"]>> {
  return {
    reachable: true,
    build: "0.4.0",
    codeTurns: false,
    workspace: false,
    codeMode: null,
    access: null,
    ...(engines ? { engines } : {}),
  };
}

function grokClient(info: () => Promise<Awaited<ReturnType<ClaudeCodeClient["bridgeInfo"]>>> | Awaited<ReturnType<ClaudeCodeClient["bridgeInfo"]>>) {
  const c = baseClient();
  c.probe = async () => true;
  c.pair = async () => READBACK;
  c.bridgeInfo = () => Promise.resolve(info());
  return c;
}

function alreadyPaired(c: ClaudeCodeClient) {
  c.load = () => ({ provider: CLAUDE_CODE_PROVIDER, secret: "kept", connected_at: READBACK.connected_at });
  c.readConnected = () => READBACK;
}

async function pair(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /I've started it/ }));
  await user.type(await screen.findByLabelText("Pairing code"), "K7F-29Q");
  await user.click(screen.getByRole("button", { name: "Pair" }));
}

describe("ClaudeCodeConnect grok", () => {
  describe("step 1", () => {
    test("Mac and Linux install Grok from the subscription, after Node, and Windows does not", async () => {
      const user = userEvent.setup();
      const { container } = render(
        <ClaudeCodeConnect
          engine="grok"
          relayBrowser={false}
          client={baseClient()}
          commands={commands}
          supportEmail="help@example.com"
          notYetBrowsers={["Firefox"]}
          onConnected={() => {}}
        />,
      );
      await user.click(screen.getByTestId("claude-code-tab-mac"));
      let text = container.textContent ?? "";
      expect(text).toContain("Grok signed in with your Grok subscription. If it is missing, paste this in Terminal:");
      expect(screen.getByTestId("grok-install")).toHaveTextContent(GROK_INSTALL_UNIX);
      expect(screen.getByRole("button", { name: "Copy install command" })).toBeInTheDocument();
      expect(text).toContain("Then sign in:");
      expect(screen.getByTestId("grok-login")).toHaveTextContent(GROK_LOGIN_UNIX);
      expect(screen.getByRole("button", { name: "Copy sign-in command" })).toBeInTheDocument();
      expect(screen.getByTestId("grok-signin-note")).toHaveTextContent(
        "Sign in with your Grok account. This app runs Grok only on your own Grok subscription, never on an API key.",
      );
      expect(screen.getByTestId("grok-version")).toHaveTextContent("This chat uses the model Grok 4.7 or newer.");
      expect(text).toContain("It is billed to your Grok subscription, and your turns stay on your computer.");
      expect(text).toContain("Firefox cannot connect to Grok yet.");
      expect(text).toContain("In Safari, Grok uses a small bridge window");
      const list = container.querySelector(".gcc-list")?.innerHTML ?? "";
      expect(list.indexOf("grok-install")).toBeGreaterThan(list.indexOf("claude-code-node-check"));
      expect(text).not.toContain("npm install -g @openai/codex");

      await user.click(screen.getByTestId("claude-code-tab-linux"));
      text = container.textContent ?? "";
      expect(text).toContain("Grok signed in with your Grok subscription. If it is missing, paste this in terminal:");
      expect(screen.getByTestId("grok-install")).toBeInTheDocument();
      expect(screen.getByTestId("claude-code-node-check")).toBeInTheDocument();

      await user.click(screen.getByTestId("claude-code-tab-windows"));
      text = container.textContent ?? "";
      expect(screen.getByTestId("grok-windows")).toHaveTextContent("Grok is not available in this chat on Windows yet.");
      expect(screen.queryByTestId("grok-install")).not.toBeInTheDocument();
      expect(screen.queryByTestId("grok-login")).not.toBeInTheDocument();
      expect(screen.queryByTestId("grok-version")).not.toBeInTheDocument();
      expect(screen.getByTestId("claude-code-node-check")).toBeInTheDocument();
      expect(text).toContain("It is billed to your Grok subscription, and your turns stay on your computer.");
      expect(screen.getByTestId("claude-code-windows-request")).toHaveAttribute("href", "mailto:help@example.com?subject=Grok%20on%20Windows");
    });

    test("the sign-in note says the app runs only on the person's Grok subscription", async () => {
      render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={baseClient()} commands={commands} onConnected={() => {}} />);
      expect(screen.getByTestId("grok-signin-note")).toHaveTextContent(
        "Sign in with your Grok account. This app runs Grok only on your own Grok subscription, never on an API key.",
      );
    });

    test("the default engine renders no Grok and does not read the hello", async () => {
      const user = userEvent.setup();
      const c = baseClient();
      const info = vi.spyOn(c, "bridgeInfo");
      const { container } = render(<ClaudeCodeConnect relayBrowser={false} client={c} commands={commands} onConnected={() => {}} />);
      for (const id of ["mac", "windows", "linux"]) {
        await user.click(screen.getByTestId(`claude-code-tab-${id}`));
        expect(container.textContent ?? "").not.toContain("Grok");
      }
      expect(info).not.toHaveBeenCalled();
    });
  });

  describe("readiness", () => {
    test("after pairing with a ready grok entry, onConnected is called once and the screen is empty", async () => {
      const user = userEvent.setup();
      const c = grokClient(() => hello([grokEngine({ ready: true })]));
      const onConnected = vi.fn();
      const { container } = render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={c} commands={commands} onConnected={onConnected} />);
      await pair(user);
      await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
      expect(onConnected).toHaveBeenCalledWith(READBACK);
      expect(container.textContent ?? "").toBe("");
    });

    test("a not-ready reason is shown, and Check again calls onConnected once it is ready", async () => {
      const user = userEvent.setup();
      const reason = "Grok is not signed in on this computer.";
      let ready = false;
      const c = grokClient(() => hello([grokEngine({ ready, ...(ready ? {} : { reason }) })]));
      const onConnected = vi.fn();
      render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={c} commands={commands} onConnected={onConnected} />);
      await pair(user);
      expect(await screen.findByTestId("grok-state")).toHaveTextContent(reason);
      expect(onConnected).not.toHaveBeenCalled();
      ready = true;
      await user.click(screen.getByTestId("grok-check-again"));
      await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    });

    test("checking with no reason shows the checking sentence", async () => {
      const user = userEvent.setup();
      const c = grokClient(() => hello([grokEngine({ ready: false, checking: true })]));
      render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={c} commands={commands} onConnected={() => {}} />);
      await pair(user);
      expect(await screen.findByTestId("grok-state")).toHaveTextContent("Checking Grok on your computer…");
    });

    test("a failed pair says Grok could not connect", async () => {
      const user = userEvent.setup();
      const c = grokClient(() => hello());
      c.pair = async () => {
        throw "nope";
      };
      render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={c} commands={commands} onConnected={() => {}} />);
      await pair(user);
      expect(await screen.findByTestId("claude-code-error")).toHaveTextContent("Grok could not connect.");
    });

    test("no engines shows the out-of-date sentence", async () => {
      const user = userEvent.setup();
      const c = grokClient(() => hello());
      const onConnected = vi.fn();
      render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={c} commands={commands} onConnected={onConnected} />);
      await pair(user);
      expect(await screen.findByTestId("grok-state")).toHaveTextContent("Your bridge is out of date. Update it to use Grok.");
      expect(onConnected).not.toHaveBeenCalled();
    });

    test("bridge 0.10.10 engines (claude and codex, no grok) say the bridge is out of date; Codex with that hello still connects", async () => {
      const engines: BridgeEngine[] = [
        { ...grokEngine(), id: "claude", name: "Claude Code", billing: "claude-subscription", account: "unknown", ready: true, codeTurns: true },
        { ...grokEngine(), id: "codex", name: "Codex", billing: "chatgpt-subscription", account: "chatgpt", ready: true },
      ];
      const user = userEvent.setup();
      const onGrok = vi.fn();
      const grokView = render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={grokClient(() => hello(engines))} commands={commands} onConnected={onGrok} />);
      await pair(user);
      expect(await screen.findByTestId("grok-state")).toHaveTextContent("Your bridge is out of date. Update it to use Grok.");
      expect(onGrok).not.toHaveBeenCalled();
      grokView.unmount();

      const onCodex = vi.fn();
      const codexView = render(<ClaudeCodeConnect engine="codex" relayBrowser={false} client={grokClient(() => hello(engines))} commands={commands} onConnected={onCodex} />);
      await pair(user);
      await waitFor(() => expect(onCodex).toHaveBeenCalledTimes(1));
      expect(onCodex).toHaveBeenCalledWith(READBACK);
      expect(codexView.container.textContent ?? "").toBe("");
    });

    test("already paired at mount keeps the install step and hides the code box", async () => {
      const c = grokClient(() => hello([grokEngine({ ready: false, reason: "Grok is not signed in." })]));
      alreadyPaired(c);
      const onConnected = vi.fn();
      render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={c} commands={commands} onConnected={onConnected} />);
      expect(await screen.findByTestId("grok-already-paired")).toHaveTextContent("Your bridge is already paired. Finish step 1, then press Check again.");
      expect(screen.queryByTestId("claude-code-command")).not.toBeInTheDocument();
      expect(screen.getByTestId("grok-install")).toBeInTheDocument();
      expect(onConnected).not.toHaveBeenCalled();
    });

    test("already paired and ready calls onConnected with readConnected", async () => {
      const c = grokClient(() => hello([grokEngine({ ready: true })]));
      alreadyPaired(c);
      const onConnected = vi.fn();
      const { container } = render(<ClaudeCodeConnect engine="grok" relayBrowser={false} client={c} commands={commands} onConnected={onConnected} />);
      await waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
      expect(onConnected).toHaveBeenCalledWith(READBACK);
      expect(container.textContent ?? "").toBe("");
    });
  });

  describe("ClaudeCodeRelayButton", () => {
    test("names Grok", async () => {
      const c = baseClient();
      c.directBlocked = async () => true;
      c.relayState = () => "closed";
      c.onRelayChange = () => () => {};
      render(<ClaudeCodeRelayButton client={c} relayBrowser engineName="Grok" />);
      expect(await screen.findByTestId("claude-code-relay-bar")).toHaveTextContent("Safari needs the bridge window for Grok.");
    });
  });
});
