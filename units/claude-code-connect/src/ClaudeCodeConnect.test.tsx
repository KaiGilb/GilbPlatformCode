import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within, fireEvent, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { bridgeCommands, createClaudeCodeClient, type ClaudeCodeReadback } from "@kaigilb/gilbplatformcode-claude-code-client";
import { ClaudeCodeConnect, ClaudeCodeBadge, ClaudeCodeRelayButton, SUPPORTED_BROWSERS, NOT_YET_BROWSERS } from "./index";
import { CLAUDE_INSTALL_UNIX, CLAUDE_INSTALL_WINDOWS, CLAUDE_LOGIN, CODEX_INSTALL_UNIX, CODEX_INSTALL_WINDOWS, CODEX_LOGIN_UNIX, CODEX_LOGIN_WINDOWS, defaultSystem, GROK_INSTALL_UNIX, GROK_LOGIN_UNIX, isRelayBrowser, isBraveBrowser, NODE_INSTALL_MAC, NODE_INSTALL_WINDOWS, SANDBOX_INSTALL_LINUX } from "./ClaudeCodeConnect";

const PRINCIPAL = "https://pelle.example/base";
let fetchMock: ReturnType<typeof vi.fn>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const commands = bridgeCommands({ origin: "https://app.example.com", basePath: "/", allowOrigin: "https://app.example.com" });
const client = () => createClaudeCodeClient({ principal: PRINCIPAL, platformOrigin: "https://gilb.com", bridgeUrl: "http://127.0.0.1:47821", getAuthHeaders: async () => ({}) });

beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function toCodeBox(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: /I've started it/ }));
}

describe("bridgeCommands", () => {
  it("builds the one-off, the always-on and the code command from the app's own origin, for the app's own bridge (not GilbApp's)", () => {
    const own = bridgeCommands({ origin: "https://app.example.com", basePath: "/", allowOrigin: "https://app.example.com", appId: "example" });
    const port = own.identity.port;
    expect(own.start).toBe(
      `curl -fsSL https://app.example.com/claude-code-bridge.mjs -o ~/.example-claude-code-bridge.mjs && node ~/.example-claude-code-bridge.mjs --port ${port} --state-dir ~/.example-claude-code-bridge --allow-origin https://app.example.com`,
    );
    expect(own.code).toBe(`node ~/.example-claude-code-bridge.mjs --code --port ${port} --state-dir ~/.example-claude-code-bridge`);
    expect(own.install).toContain("--install");
    expect(own.install).not.toContain(".gilb-claude-code-bridge");
    // The unit's own `commands` (an origin and allowOrigin, no appId) is an app of its own too: it never runs on GilbApp's file.
    expect(commands.start).not.toContain(".gilb-claude-code-bridge");
  });

  it("without allowOrigin there is no flag (an app the bridge already lists)", () => {
    const c = bridgeCommands({ origin: "https://gilb.com", basePath: "/app/" });
    expect(c.start).toBe("curl -fsSL https://gilb.com/app/claude-code-bridge.mjs -o ~/.gilb-claude-code-bridge.mjs && node ~/.gilb-claude-code-bridge.mjs");
    expect(c.install.endsWith("--install")).toBe(true);
  });

  it("derives the URL from origin and base path, tolerating slashes", () => {
    expect(bridgeCommands({ origin: "http://localhost:5197/", basePath: "/app/" }).start).toContain("http://localhost:5197/app/claude-code-bridge.mjs");
    expect(bridgeCommands({ origin: "https://x.test", basePath: "/" }).start).toContain("https://x.test/claude-code-bridge.mjs");
    expect(bridgeCommands({ origin: "https://x.test", bridgeFileUrl: "https://cdn.x.test/b.mjs" }).start).toContain("https://cdn.x.test/b.mjs");
  });

  it("never lets shell syntax into the line the person pastes", () => {
    expect(() => bridgeCommands({ origin: "https://x.test", bridgeFileUrl: "https://x.test/a; rm -rf ~" })).toThrow();
    expect(() => bridgeCommands({ origin: "https://x.test", allowOrigin: "https://x.test$(id)" })).toThrow();
    expect(() => bridgeCommands({ origin: "https://x.test/`id`" })).toThrow();
  });
});

describe("<ClaudeCodeConnect>", () => {
  it("opens on the instruction step with the always-on command only (the one-off is behind the rescue line), and does not probe yet", () => {
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    const steps = screen.getByTestId("claude-code-steps");
    expect(steps).toHaveTextContent("Claude subscription");
    expect(steps).toHaveTextContent("claude auth login");
    expect(steps).toHaveTextContent("Node.js 18 or newer");
    expect(steps).toHaveTextContent("Always On");
    expect(steps).not.toHaveTextContent("Option Always On"); // one way only: not called an Option
    expect(steps).not.toHaveTextContent("Option One Session");
    expect(steps).not.toHaveTextContent("Choose one option.");
    expect(screen.queryByTestId("claude-code-command")).not.toBeInTheDocument();
    expect(screen.getByTestId("claude-code-install-command")).toHaveTextContent(commands.install);
    expect(screen.getByTestId("claude-code-rescue")).toHaveTextContent("Always On did not install?");
    expect(steps).not.toHaveTextContent(commands.code);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Pairing code")).not.toBeInTheDocument();
  });

  it("Copy puts exactly the one-off command, and Copy always-on exactly the install command, on the clipboard", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await user.click(screen.getByTestId("claude-code-rescue"));
    await user.click(screen.getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenLastCalledWith(commands.start);
    await user.click(screen.getByRole("button", { name: "Copy always-on command" }));
    expect(writeText).toHaveBeenLastCalledWith(commands.install);
  });

  it("with no bridge running it shows the command, and Check again clears the hint once the bridge answers", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    const hint = await screen.findByTestId("claude-code-bridge-hint");
    expect(hint).toHaveTextContent(commands.install); // the Always On line is the one to paste again
    expect(hint).not.toHaveTextContent(commands.start); // the person was shown only Always On
    fetchMock.mockResolvedValue(json(200, { bridge: "gilb-claude-code-bridge" }));
    await user.click(screen.getByTestId("claude-code-recheck"));
    await vi.waitFor(() => expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Pairing code")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-recheck")).not.toBeInTheDocument();
  });

  it("pairs once with the typed code, keeps the secret in localStorage and tells the app", async () => {
    const user = userEvent.setup();
    const c = client();
    const onConnected = vi.fn<(r: ClaudeCodeReadback) => void>();
    fetchMock.mockImplementation(async (url: string) => (url.endsWith("/v1/hello") ? json(200, { bridge: "gilb-claude-code-bridge" }) : json(200, { secret: "sec" })));
    render(<ClaudeCodeConnect relayBrowser={false} client={c} commands={commands} onConnected={onConnected} />);
    await toCodeBox(user);
    await user.type(await screen.findByLabelText("Pairing code"), "K7F-29Q");
    await user.click(screen.getByRole("button", { name: "Pair" }));
    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(onConnected.mock.calls[0]![0]).toMatchObject({ provider: "claude-code", connected: true });
    expect(JSON.stringify(onConnected.mock.calls[0]![0])).not.toContain("sec");
    expect(c.load()?.secret).toBe("sec");
    const pairCall = fetchMock.mock.calls.find((x) => String(x[0]).endsWith("/v1/pair"))!;
    expect(JSON.parse(String((pairCall[1] as RequestInit).body))).toEqual({ code: "K7F-29Q", principalHash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("a wrong code shows the bridge's sentence (here, no onError) and stays on the code box", async () => {
    const user = userEvent.setup();
    const c = client();
    fetchMock.mockImplementation(async (url: string) => (url.endsWith("/v1/hello") ? json(200, { bridge: "gilb-claude-code-bridge" }) : json(401, { error: "That code is not right." })));
    render(<ClaudeCodeConnect relayBrowser={false} client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await user.type(await screen.findByLabelText("Pairing code"), "AAA-AAA");
    await user.click(screen.getByRole("button", { name: "Pair" }));
    expect(await screen.findByText("That code is not right.")).toBeInTheDocument();
    expect(c.load()).toBeNull();
    expect(screen.getByLabelText("Pairing code")).toBeInTheDocument();
  });

  it("with onError the app shows the error itself and the component shows none", async () => {
    const user = userEvent.setup();
    const onError = vi.fn();
    fetchMock.mockImplementation(async (url: string) => (url.endsWith("/v1/hello") ? json(200, { bridge: "gilb-claude-code-bridge" }) : json(401, { error: "That code is not right." })));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} onError={onError} />);
    await toCodeBox(user);
    await user.type(await screen.findByLabelText("Pairing code"), "AAA-AAA");
    await user.click(screen.getByRole("button", { name: "Pair" }));
    await vi.waitFor(() => expect(onError).toHaveBeenLastCalledWith("That code is not right."));
    expect(screen.queryByTestId("claude-code-error")).not.toBeInTheDocument();
  });

  it("an app's own Button component is used for every button", () => {
    const Button = ({ variant, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) => <button data-my-button={variant} {...rest} />;
    const { container } = render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} Button={Button} />);
    expect(container.querySelectorAll("button")).toHaveLength(10); // + the Copy button of the Claude Code install line
    expect(container.querySelectorAll("button[data-my-button=ghost]")).toHaveLength(6);
    expect(container.querySelectorAll(".gcc-btn")).toHaveLength(0);
  });
});

describe("<ClaudeCodeConnect> sections", () => {
  const renderIt = () => render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);

  it("shows three separate groups with the exact headings", () => {
    renderIt();
    for (const name of ["1 · Before you start", "2 · Start the bridge on your computer", "3 · Enter your pairing code"]) {
      expect(screen.getByRole("group", { name })).toBeInTheDocument();
      expect(screen.getByRole("heading", { name })).toBeInTheDocument();
    }
  });

  it("gives the get-code command its own box with a Copy that copies exactly it", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    renderIt();
    await toCodeBox(user);
    expect(screen.getByTestId("claude-code-code-command")).toHaveTextContent(commands.code);
    await user.click(screen.getByRole("button", { name: "Copy code command" }));
    expect(writeText).toHaveBeenLastCalledWith(commands.code);
  });

  it("notes that the command must start with node", async () => {
    renderIt();
    await toCodeBox(userEvent.setup());
    expect(screen.getByTestId("claude-code-node-note")).toHaveTextContent('Type it exactly, starting with node. Without node your Mac answers "Permission denied".');
  });

  it("gives claude auth login its own Copy", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    renderIt();
    await user.click(screen.getByRole("button", { name: "Copy sign-in command" }));
    expect(writeText).toHaveBeenLastCalledWith("claude auth login");
  });

  it("puts the enter-code button in section 3 and the two start choices in section 2 (the second after the rescue line)", async () => {
    renderIt();
    await userEvent.setup().click(screen.getByTestId("claude-code-rescue"));
    expect(screen.getByRole("group", { name: "3 · Enter your pairing code" })).toContainElement(screen.getByRole("button", { name: /I've started it/ }));
    const two = screen.getByRole("group", { name: "2 · Start the bridge on your computer" });
    expect(two).toContainElement(screen.getByTestId("claude-code-install-command"));
    expect(two).toContainElement(screen.getByTestId("claude-code-command"));
  });
});

describe("<ClaudeCodeConnect> wording round CM2", () => {
  const renderIt = () => render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);

  it("section 1 says signed in using Terminal, explains Node.js, links nodejs.org, and copies node --version", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    renderIt();
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(one).toHaveTextContent("signed in");
    expect(one).toHaveTextContent("Terminal");
    expect(one).toHaveTextContent("Node.js 18 or newer");
    expect(screen.getByTestId("claude-code-node-check")).toHaveTextContent("node --version");
    await user.click(screen.getByRole("button", { name: "Copy node check command" }));
    expect(writeText).toHaveBeenLastCalledWith("node --version");
    const link = screen.getByRole("link", { name: "nodejs.org" });
    expect(link).toHaveAttribute("href", "https://nodejs.org");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("Mac Node step shows the exact installer command, Copy copies it, and the nodejs.org link stays", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    renderIt();
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    const expected = "V=$(curl -fsSL https://nodejs.org/dist/index.tab | awk -F'\\t' 'NR>1 && $10!=\"-\" && v==\"\" {v=$1} END {print v}') && curl -fsSL \"https://nodejs.org/dist/$V/node-$V.pkg\" -o /tmp/node.pkg && sudo installer -pkg /tmp/node.pkg -target /";
    expect(NODE_INSTALL_MAC).toBe(expected);
    expect(screen.getByTestId("claude-code-node-install").textContent).toBe(expected);
    expect(one).toHaveTextContent("If it is missing, paste this in Terminal. It downloads the official installer from nodejs.org and asks for your Mac password:");
    expect(one).toHaveTextContent("Then close and reopen Terminal and check again with node --version. Or get it from nodejs.org.");
    await user.click(screen.getByRole("button", { name: "Copy Node install command" }));
    expect(writeText).toHaveBeenLastCalledWith(expected);
    expect(within(one).getByRole("link", { name: "nodejs.org" })).toHaveAttribute("href", "https://nodejs.org");
  });

  it("Linux has no Node install command (the Mac installer does not apply) and keeps the nodejs.org line", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(screen.getByTestId("claude-code-tab-linux"));
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(screen.queryByTestId("claude-code-node-install")).not.toBeInTheDocument();
    expect(one).toHaveTextContent("Get it from nodejs.org if it is missing.");
  });

  it("section 2 shows Always On alone (no Option); the rescue line opens Option One Session and then both are Options", async () => {
    renderIt();
    const user = userEvent.setup();
    const two = screen.getByRole("group", { name: "2 · Start the bridge on your computer" });
    expect(within(two).getByText("Always On")).toBeInTheDocument();
    expect(within(two).queryByText("Option Always On")).not.toBeInTheDocument();
    expect(within(two).queryByText("Option One Session")).not.toBeInTheDocument();
    expect(two).not.toHaveTextContent("Choose one option.");
    await user.click(within(two).getByRole("button", { name: "Always On did not install?" }));
    expect(within(two).getByText("Option One Session")).toBeInTheDocument();
    expect(within(two).getByText("Option Always On")).toBeInTheDocument();
    expect(within(two).queryByRole("button", { name: "Always On did not install?" })).not.toBeInTheDocument();
    expect(two).not.toHaveTextContent("Choose one option.");
    expect(two).not.toHaveTextContent("Just this time");
  });

  it("section 3 has the Always On line alone; after the rescue line it also has the One Session line", async () => {
    const user = userEvent.setup();
    const first = renderIt();
    await toCodeBox(user);
    let three = screen.getByRole("group", { name: "3 · Enter your pairing code" });
    expect(three).toHaveTextContent("Get your code by pasting this in Terminal.");
    expect(three).not.toHaveTextContent("Option Always On");
    expect(three).not.toHaveTextContent("Option One Session");
    first.unmount();
    renderIt();
    await user.click(screen.getByTestId("claude-code-rescue"));
    await toCodeBox(user);
    three = screen.getByRole("group", { name: "3 · Enter your pairing code" });
    expect(three).toHaveTextContent("Option Always On: get your code by pasting this in Terminal.");
    expect(three).toHaveTextContent("Option One Session: the code is shown in the Terminal window.");
  });
});

describe("defaultSystem", () => {
  it("picks the tab from the browser's platform string", () => {
    expect(defaultSystem("Win32")).toBe("windows");
    expect(defaultSystem("Windows")).toBe("windows");
    expect(defaultSystem("Linux x86_64")).toBe("linux");
    expect(defaultSystem("Linux armv8l; Android")).toBe("mac");
    expect(defaultSystem("MacIntel")).toBe("mac");
    expect(defaultSystem("")).toBe("mac");
  });
});

describe("<ClaudeCodeConnect> system tabs CM3", () => {
  const renderIt = () => render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
  const tab = (n: "mac" | "windows" | "linux") => screen.getByTestId(`claude-code-tab-${n}`);

  it("shows three tabs in order Mac, Windows, Linux with the tabs wiring", () => {
    renderIt();
    const list = screen.getByRole("tablist", { name: "Your computer" });
    const tabs = within(list).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Mac", "Windows", "Linux"]);
    expect(tabs.filter((t) => t.getAttribute("aria-selected") === "true")).toEqual([tab("mac")]);
    expect(tab("mac")).toHaveAttribute("tabindex", "0");
    expect(tab("windows")).toHaveAttribute("tabindex", "-1");
    expect(tab("linux")).toHaveAttribute("tabindex", "-1");
    const panels = screen.getAllByRole("tabpanel");
    expect(panels).toHaveLength(1);
    expect(tab("mac")).toHaveAttribute("aria-controls", panels[0]!.id);
    expect(panels[0]).toHaveAttribute("aria-labelledby", tab("mac").id);
    expect(screen.getByTestId("claude-code-steps")).toContainElement(list);
  });

  it("arrow keys move and select with wrap-around, Home and End jump", async () => {
    const user = userEvent.setup();
    renderIt();
    tab("mac").focus();
    await user.keyboard("{ArrowRight}");
    expect(tab("windows")).toHaveAttribute("aria-selected", "true");
    expect(tab("windows")).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(tab("linux")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowRight}");
    expect(tab("mac")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowLeft}");
    expect(tab("linux")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Home}");
    expect(tab("mac")).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{End}");
    expect(tab("linux")).toHaveAttribute("aria-selected", "true");
    expect(screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") === "true")).toHaveLength(1);
  });

  it("Linux has both options like the Mac, with the same lines, and no Mac or Windows words", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(tab("linux"));
    const panel = screen.getByRole("tabpanel");
    expect(within(panel).getByTestId("claude-code-command")).toHaveTextContent(commands.start);
    expect(within(panel).getByTestId("claude-code-install-command")).toHaveTextContent(commands.install);
    expect(screen.queryByTestId("claude-code-code-command")).not.toBeInTheDocument(); // the code command is on the code screen
    expect(panel).toHaveTextContent("Option One Session");
    expect(panel).toHaveTextContent("Option Always On");
    expect(panel).toHaveTextContent("Choose one option.");
    expect(panel).toHaveTextContent("Paste this once in terminal. It starts by itself each time you log in.");
    expect(panel).not.toHaveTextContent("Your Mac");
    expect(panel).not.toHaveTextContent("your Mac");
    expect(panel).not.toHaveTextContent("Terminal");
    expect(panel).not.toHaveTextContent("PowerShell");
    expect(within(panel).getByRole("button", { name: /I've started it, enter code/ })).toBeInTheDocument();
  });

  it("Linux section 1 has the apt line for bubblewrap and socat with its own Copy, and the other tabs do not", async () => {
    const user = userEvent.setup();
    renderIt();
    expect(screen.queryByTestId("claude-code-linux-sandbox-command")).not.toBeInTheDocument();
    await user.click(tab("linux"));
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(within(one).getByTestId("claude-code-linux-sandbox-command").textContent).toBe(SANDBOX_INSTALL_LINUX);
    expect(SANDBOX_INSTALL_LINUX).toBe("sudo apt-get install -y curl bubblewrap socat");
    expect(one).toHaveTextContent("First install three small programs. Option Always On does not install without them.");
    expect(one).toHaveTextContent("Other systems install the same programs their own way.");
    const list = one.querySelector(".gcc-list")!;
    expect(within(one).getByTestId("claude-code-linux-sandbox-command").compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(one).getByTestId("claude-code-linux-sandbox-copy")).toHaveTextContent("Copy");
    await user.click(tab("windows"));
    expect(screen.queryByTestId("claude-code-linux-sandbox-command")).not.toBeInTheDocument();
    await user.click(tab("mac"));
    expect(screen.queryByTestId("claude-code-linux-sandbox-command")).not.toBeInTheDocument();
  });

  it("Mac has the always-on box, the one-off box after the rescue line (the code command is on the code screen) and none of the per-system lines", async () => {
    renderIt();
    expect(screen.getByTestId("claude-code-install-command")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-command")).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByTestId("claude-code-rescue"));
    expect(screen.getByTestId("claude-code-command")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-code-command")).not.toBeInTheDocument();
    const steps = screen.getByTestId("claude-code-steps");
    expect(steps).not.toHaveTextContent("Mac only for now.");
    expect(steps).not.toHaveTextContent("Mac and Linux.");
    expect(steps).not.toHaveTextContent("Windows: not supported yet.");
  });

  it("the code entry survives switching between Mac and Linux", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(json(200, { bridge: "gilb-claude-code-bridge" }));
    renderIt();
    await toCodeBox(user);
    await user.type(await screen.findByLabelText("Pairing code"), "K7F");
    await user.click(tab("linux"));
    expect(screen.getByLabelText("Pairing code")).toHaveValue("K7F");
    await user.click(tab("mac"));
    expect(screen.getByLabelText("Pairing code")).toHaveValue("K7F");
  });
});

describe("copy boxes on the first screen, in the order shown", () => {
  const cases = [
    ["claude", "mac", [CLAUDE_INSTALL_UNIX, CLAUDE_LOGIN, "node --version", NODE_INSTALL_MAC, commands.install]],
    ["claude", "windows", [CLAUDE_INSTALL_WINDOWS, CLAUDE_LOGIN, "node --version", NODE_INSTALL_WINDOWS, commands.windows.install]],
    ["claude", "linux", [SANDBOX_INSTALL_LINUX, CLAUDE_INSTALL_UNIX, CLAUDE_LOGIN, "node --version", commands.install, commands.start]],
    ["codex", "mac", ["node --version", NODE_INSTALL_MAC, CODEX_INSTALL_UNIX, CODEX_LOGIN_UNIX, commands.install]],
    ["codex", "windows", ["node --version", NODE_INSTALL_WINDOWS, CODEX_INSTALL_WINDOWS, CODEX_LOGIN_WINDOWS, commands.windows.install]],
    ["codex", "linux", [SANDBOX_INSTALL_LINUX, "node --version", CODEX_INSTALL_UNIX, CODEX_LOGIN_UNIX, commands.install, commands.start]],
    ["grok", "mac", ["node --version", NODE_INSTALL_MAC, GROK_INSTALL_UNIX, GROK_LOGIN_UNIX, commands.install]],
    ["grok", "windows", ["node --version", NODE_INSTALL_WINDOWS, commands.windows.install]],
    ["grok", "linux", [SANDBOX_INSTALL_LINUX, "node --version", GROK_INSTALL_UNIX, GROK_LOGIN_UNIX, commands.install, commands.start]],
  ] as const;

  it.each(cases)("%s on %s", async (engine, sys, expected) => {
    const user = userEvent.setup();
    const { container } = render(
      <ClaudeCodeConnect engine={engine} relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />,
    );
    await user.click(screen.getByTestId(`claude-code-tab-${sys}`));
    expect([...container.querySelectorAll(".gcc-cmd__code")].map((el) => el.textContent)).toEqual([...expected]);
  });
});

// Supported browsers (Kai, 2026-11-07), from a measurement on a Mac, 2026-11-05, bridge 0.1.6:
// Chrome and Edge pass, Safari and Brave fail directly; Safari works through the bridge window. Mac tab only; Linux and Windows are not measured.
describe("<ClaudeCodeConnect> supported browsers", () => {
  const renderIt = () => render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} supportEmail="support@gilb.com" />);
  const tab = (n: "mac" | "windows" | "linux") => screen.getByTestId(`claude-code-tab-${n}`);
  const ALLOW_BEFORE = "When you pair, your browser may ask to use apps on this device. Choose Allow.";
  const SAFARI = "In Safari, Claude Code uses a small bridge window (step 3). Keep it open while you chat. ";
  const BRAVE = "Brave needs one setting, shown here when you open this page in Brave. ";
  // DOM textContent joins list items with no space.
  const BRAVE_BLOCK_TEXT = [
    "Brave: allow it once yourself. Brave does not ask.",
    "In Brave's address bar, click the small icon with two sliders, at the far left just before this site's address.",
    "In the panel that opens, click Site settings at the bottom. It opens in a new tab.",
    "Scroll to the very bottom of that list and find Apps on device. (Not Local network, just above it: leave that one as it is.)",
    "Set Apps on device to Allow.",
    "Go back to this tab. You can now pair.",
  ].join("");
  const BROWSER_TEXT = "Supported browsers: Chrome, Edge, Safari and Brave. " + SAFARI + BRAVE + ALLOW_BEFORE;

  it("the lists are the measured ones", () => {
    expect(SUPPORTED_BROWSERS).toEqual(["Chrome", "Edge", "Safari", "Brave"]);
    expect(NOT_YET_BROWSERS).toEqual([]);
  });

  it("Mac: section 1 leads with a supported browser, and the browser item is first with exactly the text", () => {
    renderIt();
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(one).toHaveTextContent("You need a supported browser and two programs on your computer:");
    expect(one).not.toHaveTextContent("You need two programs on your computer:");
    const item = screen.getByTestId("claude-code-supported-browsers");
    expect(item.textContent?.replace(/\s+/g, " ").trim()).toBe(BROWSER_TEXT);
    expect(within(item).getByText("Supported browsers: Chrome, Edge, Safari and Brave.").tagName).toBe("STRONG");
    const items = one.querySelectorAll("ul.gcc-list > li");
    expect(items).toHaveLength(3);
    expect(items[0]).toBe(item);
    expect(item).not.toHaveTextContent("Gilb");
  });

  it("Mac, not Brave: the item has the short Brave sentence and no steps block", () => {
    renderIt();
    expect(screen.getByTestId("claude-code-supported-browsers")).toHaveTextContent(BRAVE.trim());
    expect(screen.queryByTestId("claude-code-brave-steps")).not.toBeInTheDocument();
  });

  it("Mac, Brave: the item shows the steps block (ordered list, 5 items, exact text, last step 'You can now pair'), not the short sentence", () => {
    render(<ClaudeCodeConnect relayBrowser={false} braveBrowser client={client()} commands={commands} onConnected={() => {}} />);
    const item = screen.getByTestId("claude-code-supported-browsers");
    const block = within(item).getByTestId("claude-code-brave-steps");
    expect(within(block).getByText("Brave: allow it once yourself. Brave does not ask.").tagName).toBe("STRONG");
    const ol = block.querySelector("ol");
    expect(ol).not.toBeNull();
    expect(Array.from(ol!.querySelectorAll(":scope > li")).map((li) => li.textContent)).toEqual([
      "In Brave's address bar, click the small icon with two sliders, at the far left just before this site's address.",
      "In the panel that opens, click Site settings at the bottom. It opens in a new tab.",
      "Scroll to the very bottom of that list and find Apps on device. (Not Local network, just above it: leave that one as it is.)",
      "Set Apps on device to Allow.",
      "Go back to this tab. You can now pair.",
    ]);
    expect(block.textContent).not.toContain("gilb.com");
    expect(item).not.toHaveTextContent("Brave needs one setting");
    expect(block.querySelector("ol")!.className).toBe("gcc-steps-list");
    expect(block.querySelector(".gcc-list")).toBeNull();
    expect(item).not.toHaveTextContent(ALLOW_BEFORE);
    expect(item).not.toHaveTextContent("your browser may ask");
    expect(item.textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Supported browsers: Chrome, Edge, Safari and Brave. " + SAFARI.trim() + " " + BRAVE_BLOCK_TEXT,
    );
  });

  it("Mac: the item carries the allow sentence, exact text", () => {
    renderIt();
    expect(screen.getByTestId("claude-code-supported-browsers")).toHaveTextContent(ALLOW_BEFORE);
  });

  it("an empty not-yet list drops the cannot-connect sentence", () => {
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} notYetBrowsers={[]} />);
    const text = screen.getByTestId("claude-code-supported-browsers").textContent?.replace(/\s+/g, " ").trim();
    expect(text).toBe(BROWSER_TEXT);
    expect(text).not.toContain("cannot connect");
  });

  it("a one-item not-yet list reads 'it'", () => {
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} notYetBrowsers={["Brave"]} />);
    expect(screen.getByTestId("claude-code-supported-browsers").textContent?.replace(/\s+/g, " ").trim()).toBe(
      "Supported browsers: Chrome, Edge, Safari and Brave. Brave cannot connect to Claude Code yet. If you are in it, open this page in Chrome, Edge, Safari or Brave. " + SAFARI + BRAVE + ALLOW_BEFORE,
    );
  });

  it("the supported list can be passed in", () => {
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} supportedBrowsers={["Chrome"]} notYetBrowsers={["Brave"]} />);
    expect(screen.getByTestId("claude-code-supported-browsers")).toHaveTextContent("Supported browsers: Chrome. Brave cannot connect to Claude Code yet. If you are in it, open this page in Chrome.");
    expect(screen.getByTestId("claude-code-supported-browsers")).not.toHaveTextContent("In Brave, allow it once");
  });

  it("Linux: section 1 keeps the two-programs line and shows no browser item", async () => {
    const user = userEvent.setup();
    renderIt();
    await user.click(tab("linux"));
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(one).toHaveTextContent("You need two programs on your computer:");
    expect(one).not.toHaveTextContent("supported browser");
    expect(screen.queryByTestId("claude-code-supported-browsers")).not.toBeInTheDocument();
    expect(one.querySelectorAll("ul.gcc-list > li")).toHaveLength(2);
  });
});

describe("<ClaudeCodeConnect> allow hint in step 3", () => {
  const ALLOW_AFTER =
    "If your browser asked to let this page use apps on this device, choose Allow. If you chose Block, open the site settings (the icon left of the address) and allow it, then check again.";

  it.each(["mac", "linux", "windows"] as const)("%s: shown with exact text when the bridge check fails, absent before", async (sys) => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await user.click(screen.getByTestId(`claude-code-tab-${sys}`));
    expect(screen.queryByTestId("claude-code-allow-hint")).not.toBeInTheDocument();
    await toCodeBox(user);
    const hint = await screen.findByTestId("claude-code-allow-hint");
    expect(hint.textContent).toBe(ALLOW_AFTER);
    expect(screen.getByTestId("claude-code-bridge-hint")).toContainElement(hint);
  });

  it("absent when the bridge answers", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(json(200, { bridge: "gilb-claude-code-bridge" }));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await screen.findByLabelText("Pairing code");
    expect(screen.queryByTestId("claude-code-allow-hint")).not.toBeInTheDocument();
  });
});

// Spec: F.ClaudeCodeCodeFieldAlways (Kai, 2026-11-04) — in step 3 the code field and Pair are always there,
// whatever the bridge check said; "Check again" looks again without losing what was typed.
describe("<ClaudeCodeConnect> code field always shown", () => {
  const hello = () => json(200, { bridge: "gilb-claude-code-bridge" });

  it("when the bridge check says not reachable, the field, Pair and Check again are all there and the field takes typing", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    expect(await screen.findByTestId("claude-code-bridge-hint")).toBeInTheDocument();
    const field = screen.getByLabelText("Pairing code");
    expect(field).toBeEnabled();
    await user.type(field, "K7F-29Q");
    expect(field).toHaveValue("K7F-29Q");
    expect(screen.getByRole("button", { name: "Pair" })).toBeEnabled();
    expect(screen.getByTestId("claude-code-recheck")).toHaveTextContent("Check again");
    expect(screen.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("Check again keeps what the person typed", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await screen.findByTestId("claude-code-bridge-hint");
    await user.type(screen.getByLabelText("Pairing code"), "K7F-29Q");
    await user.click(screen.getByTestId("claude-code-recheck"));
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter((x) => String(x[0]).endsWith("/v1/hello"))).toHaveLength(2));
    expect(screen.getByLabelText("Pairing code")).toHaveValue("K7F-29Q");
    expect(screen.getByTestId("claude-code-bridge-hint")).toBeInTheDocument();
    fetchMock.mockResolvedValue(hello());
    await user.click(screen.getByTestId("claude-code-recheck"));
    await vi.waitFor(() => expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Pairing code")).toHaveValue("K7F-29Q");
  });

  it("Pair still works after the first check said not reachable, and clears the hint", async () => {
    const user = userEvent.setup();
    const c = client();
    const onConnected = vi.fn<(r: ClaudeCodeReadback) => void>();
    let firstHello = true;
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/v1/hello")) {
        if (firstHello) {
          firstHello = false;
          throw new TypeError("Failed to fetch");
        }
        return hello();
      }
      return json(200, { secret: "sec" });
    });
    render(<ClaudeCodeConnect relayBrowser={false} client={c} commands={commands} onConnected={onConnected} />);
    await toCodeBox(user);
    await screen.findByTestId("claude-code-bridge-hint");
    await user.type(screen.getByLabelText("Pairing code"), "K7F-29Q");
    await user.click(screen.getByRole("button", { name: "Pair" }));
    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(c.load()?.secret).toBe("sec");
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
  });

  it("while the first check is still running, the field takes typing", async () => {
    const user = userEvent.setup();
    fetchMock.mockReturnValue(new Promise(() => {}));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    const field = screen.getByLabelText("Pairing code");
    expect(field).toBeEnabled();
    await user.type(field, "K7F-29Q");
    expect(field).toHaveValue("K7F-29Q");
    expect(screen.getByRole("button", { name: "Pair" })).toBeEnabled();
  });

  it("Pair is off while the field is empty", async () => {
    const user = userEvent.setup();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await screen.findByTestId("claude-code-bridge-hint");
    expect(screen.getByRole("button", { name: "Pair" })).toBeDisabled();
  });

  it("when the bridge is really down, Pair shows the error and the hint, and the field stays", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/v1/hello")) return hello();
      throw new TypeError("Failed to fetch");
    });
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await user.type(screen.getByLabelText("Pairing code"), "K7F-29Q");
    await user.click(screen.getByRole("button", { name: "Pair" }));
    expect(await screen.findByTestId("claude-code-error")).toBeInTheDocument();
    expect(screen.getByTestId("claude-code-bridge-hint")).toBeInTheDocument();
    expect(screen.getByLabelText("Pairing code")).toBeInTheDocument();
    expect(screen.getByTestId("claude-code-recheck")).toBeInTheDocument();
  });
});

describe("<ClaudeCodeBadge>", () => {
  it("is a small stack: the name on top, Disconnect directly beneath", async () => {
    const user = userEvent.setup();
    const onDisconnect = vi.fn();
    render(<ClaudeCodeBadge onDisconnect={onDisconnect} />);
    const group = screen.getByRole("group", { name: "Claude Code connected" });
    expect(group.children).toHaveLength(2);
    expect(group.children[0]).toHaveTextContent(/^Claude Code$/);
    expect(group.children[1]).toHaveAccessibleName("Claude Code connected — disconnect");
    await user.click(screen.getByTestId("claude-code-connected"));
    expect(onDisconnect).toHaveBeenCalledTimes(1);
  });
});

type RelayState = "closed" | "opening" | "open";
/** A real client with the relay methods replaced by recorders. */
function stubClient(over: { openRelay?: () => Promise<boolean>; directBlocked?: () => Promise<boolean>; probe?: () => Promise<boolean>; state?: RelayState } = {}) {
  const c = client();
  const listeners = new Set<(s: RelayState) => void>();
  let state: RelayState = over.state ?? "closed";
  const calls = { openRelay: 0, probe: 0, directBlocked: 0 };
  c.openRelay = () => {
    calls.openRelay++;
    return over.openRelay ? over.openRelay() : Promise.resolve(true);
  };
  c.probe = async () => {
    calls.probe++;
    return over.probe ? over.probe() : false;
  };
  c.directBlocked = async () => {
    calls.directBlocked++;
    return over.directBlocked ? over.directBlocked() : true;
  };
  c.relayState = () => state;
  c.onRelayChange = (cb) => {
    listeners.add(cb);
    return () => void listeners.delete(cb);
  };
  const fire = (s: RelayState) => {
    state = s;
    listeners.forEach((l) => l(s));
  };
  return { c, calls, fire, listeners };
}

const RELAY_OFFER_TEXT =
  "Safari reaches the bridge only through a small window. Press the button, then keep the window open while you chat (you can minimise it). If the window says it cannot connect, check the bridge is running: paste the Always On command from step 2 again.";
const RELAY_FAILED_TEXT =
  "The bridge window did not open. If Safari blocked it, allow pop-ups for this site (Safari › Settings for This Website › Pop-up Windows › Allow) and try again. If it opened but stayed empty, your bridge is older: run the Always On command in step 2 again to update it.";

describe("<ClaudeCodeConnect> bridge window block in step 3", () => {
  it.each(["mac", "linux"] as const)("%s: step 3 is there on the first screen and on the code screen, with exact text", async (sys) => {
    const user = userEvent.setup();
    const { c } = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await user.click(screen.getByTestId(`claude-code-tab-${sys}`));
    const offer = RELAY_OFFER_TEXT.replace("it). If", "it).If");
    expect(screen.getByTestId("claude-code-relay")).toHaveTextContent(offer);
    await toCodeBox(user);
    const block = await screen.findByTestId("claude-code-relay");
    expect(block).toHaveTextContent(offer);
    expect(screen.getByTestId("claude-code-relay-open")).toHaveTextContent("Open bridge window");
    expect(screen.queryByTestId("claude-code-relay-failed")).not.toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-allow-hint")).not.toBeInTheDocument();
  });

  it("Safari, relay closed, bridge check not answered yet: the note and the button are there at once", async () => {
    const user = userEvent.setup();
    const { c } = stubClient({ probe: () => new Promise<boolean>(() => {}) });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    expect(screen.getByTestId("claude-code-relay")).toHaveTextContent(RELAY_OFFER_TEXT.replace("it). If", "it).If"));
    expect(screen.getByTestId("claude-code-relay-open")).toHaveTextContent("Open bridge window");
  });

  it("Safari, relay open: the line 'The bridge window is open.' and no button", async () => {
    const user = userEvent.setup();
    const { c } = stubClient({ probe: async () => true, state: "open" });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    expect(screen.queryByTestId("claude-code-relay-open")).not.toBeInTheDocument();
    expect(screen.getByTestId("claude-code-relay")).toHaveTextContent("The bridge window is open.");
    await toCodeBox(user);
    await screen.findByLabelText("Pairing code");
    expect(screen.queryByTestId("claude-code-relay-open")).not.toBeInTheDocument();
    expect(screen.getByTestId("claude-code-relay")).toHaveTextContent("The bridge window is open.");
  });

  it("Safari: four numbered steps on both screens, step 3 Open the bridge window, step 4 the code", async () => {
    const user = userEvent.setup();
    const { c } = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    const heads = () => screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent);
    expect(heads()).toEqual(["1 · Before you start", "2 · Start the bridge on your computer", "3 · Open the bridge window", "4 · Enter your pairing code"]);
    expect(within(screen.getByRole("group", { name: "3 · Open the bridge window" })).getByTestId("claude-code-relay-open")).toBeInTheDocument();
    await toCodeBox(user);
    expect(heads()).toContain("3 · Open the bridge window");
    expect(heads()).toContain("4 · Enter your pairing code");
    expect(heads()).not.toContain("3 · Enter your pairing code");
  });

  it("Safari, first screen: pressing the step 3 button does not leave the first screen", async () => {
    const user = userEvent.setup();
    const { c, calls } = stubClient({ probe: async () => false, openRelay: async () => true });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await user.click(screen.getByTestId("claude-code-relay-open"));
    expect(calls.openRelay).toBe(1);
    expect(screen.getByTestId("claude-code-steps")).toBeInTheDocument();
    expect(screen.queryByLabelText("Pairing code")).not.toBeInTheDocument();
  });

  it("not Safari: three steps, no bridge-window step", async () => {
    const user = userEvent.setup();
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    expect(screen.getAllByRole("heading", { level: 3 }).map((h) => h.textContent)).toEqual(["1 · Before you start", "2 · Start the bridge on your computer", "3 · Enter your pairing code"]);
    expect(screen.queryByTestId("claude-code-relay")).not.toBeInTheDocument();
    expect(screen.queryByText("3 · Open the bridge window")).not.toBeInTheDocument();
    void user;
  });

  it("not Safari: no bridge-window note, even when the check fails", async () => {
    const user = userEvent.setup();
    const { c } = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect relayBrowser={false} client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await screen.findByTestId("claude-code-bridge-hint");
    expect(screen.queryByTestId("claude-code-relay")).not.toBeInTheDocument();
  });

  it("the bridge-window button is a filled button, not the ghost variant (both places)", async () => {
    const user = userEvent.setup();
    const seen: Array<string | undefined> = [];
    const Button = ({ variant, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: string }) => {
      if (String(rest["data-testid" as keyof typeof rest]).startsWith("claude-code-relay")) seen.push(variant);
      return <button data-variant={variant} {...rest} />;
    };
    const { c } = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} Button={Button} />);
    await toCodeBox(user);
    expect(screen.getByTestId("claude-code-relay-open")).not.toHaveAttribute("data-variant", "ghost");
    const b = stubClient({ directBlocked: async () => true });
    render(<ClaudeCodeRelayButton relayBrowser client={b.c} Button={Button} />);
    expect(await screen.findByTestId("claude-code-relay-bar-open")).not.toHaveAttribute("data-variant", "ghost");
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen).not.toContain("ghost");
  });

  it("a plain default button gets the primary class, not the ghost class", async () => {
    const user = userEvent.setup();
    const { c } = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    expect(screen.getByTestId("claude-code-relay-open")).toHaveClass("gcc-btn--primary");
    expect(screen.getByTestId("claude-code-relay-open")).not.toHaveClass("gcc-btn--ghost");
  });

  it("the click calls openRelay synchronously, before anything is awaited", async () => {
    const user = userEvent.setup();
    let probes = 0;
    const { c, calls } = stubClient({ probe: async () => (++probes, false), openRelay: () => new Promise(() => {}) });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    const btn = await screen.findByTestId("claude-code-relay-open");
    expect(calls.openRelay).toBe(0);
    fireEvent.click(btn);
    expect(calls.openRelay).toBe(1); // no await between the click and the call
  });

  it("true: runs the check again, bridgeUp becomes true and the block goes", async () => {
    const user = userEvent.setup();
    let up = false;
    // eslint-disable-next-line prefer-const
    let fireRef: (s: RelayState) => void = () => {};
    const { c, calls, fire } = stubClient({ probe: async () => up, openRelay: async () => ((up = true), fireRef("open"), true) });
    fireRef = (s) => act(() => fire(s));
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await user.click(await screen.findByTestId("claude-code-relay-open"));
    await waitFor(() => expect(screen.queryByTestId("claude-code-relay-open")).not.toBeInTheDocument());
    expect(screen.getByTestId("claude-code-relay")).toHaveTextContent("The bridge window is open.");
    expect(calls.probe).toBe(2);
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
  });

  it("false: shows the failed text exactly, and the block stays", async () => {
    const user = userEvent.setup();
    const { c, calls } = stubClient({ probe: async () => false, openRelay: async () => false });
    render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await user.click(await screen.findByTestId("claude-code-relay-open"));
    const failed = await screen.findByTestId("claude-code-relay-failed");
    expect(failed.textContent).toBe(RELAY_FAILED_TEXT);
    expect(calls.probe).toBe(1);
    expect(screen.getByTestId("claude-code-relay")).toBeInTheDocument();
  });

  it("while opening the button is disabled and reads Opening…, and it unsubscribes on unmount", async () => {
    const user = userEvent.setup();
    const { c, fire, listeners } = stubClient({ probe: async () => false });
    const view = render(<ClaudeCodeConnect relayBrowser client={c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    const btn = await screen.findByTestId("claude-code-relay-open");
    expect(btn).toBeEnabled();
    act(() => fire("opening"));
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent("Opening…");
    act(() => fire("closed"));
    expect(btn).toBeEnabled();
    expect(listeners.size).toBe(1);
    view.unmount();
    expect(listeners.size).toBe(0);
  });
});

describe("<ClaudeCodeRelayButton>", () => {
  it("renders nothing while the relay is open", async () => {
    const { c, calls } = stubClient({ state: "open", directBlocked: async () => true });
    const { container } = render(<ClaudeCodeRelayButton relayBrowser client={c} />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    expect(calls.directBlocked).toBeLessThanOrEqual(1);
  });

  it("renders nothing when direct calls are not blocked", async () => {
    const { c, calls } = stubClient({ directBlocked: async () => false });
    const { container } = render(<ClaudeCodeRelayButton relayBrowser client={c} />);
    await act(async () => {});
    expect(calls.directBlocked).toBe(1);
    expect(container).toBeEmptyDOMElement();
  });

  it("renders the block when blocked, with exact text", async () => {
    const { c } = stubClient({ directBlocked: async () => true });
    render(<ClaudeCodeRelayButton relayBrowser client={c} />);
    const bar = await screen.findByTestId("claude-code-relay-bar");
    expect(bar).toHaveTextContent("Safari needs the bridge window for Claude Code.");
    expect(screen.getByTestId("claude-code-relay-bar-open")).toHaveTextContent("Open bridge window");
  });

  it("the click calls openRelay synchronously; true calls onOpened", async () => {
    const onOpened = vi.fn();
    const { c, calls } = stubClient({ openRelay: async () => true });
    render(<ClaudeCodeRelayButton relayBrowser client={c} onOpened={onOpened} />);
    const btn = await screen.findByTestId("claude-code-relay-bar-open");
    fireEvent.click(btn);
    expect(calls.openRelay).toBe(1);
    await waitFor(() => expect(onOpened).toHaveBeenCalledTimes(1));
  });

  it("false: onFailed gets the failed text; without onFailed it shows inline", async () => {
    const onFailed = vi.fn();
    const a = stubClient({ openRelay: async () => false });
    const first = render(<ClaudeCodeRelayButton relayBrowser client={a.c} onFailed={onFailed} />);
    fireEvent.click(await screen.findByTestId("claude-code-relay-bar-open"));
    await waitFor(() => expect(onFailed).toHaveBeenCalledWith(RELAY_FAILED_TEXT));
    expect(screen.queryByTestId("claude-code-relay-bar-failed")).not.toBeInTheDocument();
    first.unmount();
    const b = stubClient({ openRelay: async () => false });
    render(<ClaudeCodeRelayButton relayBrowser client={b.c} />);
    fireEvent.click(await screen.findByTestId("claude-code-relay-bar-open"));
    expect((await screen.findByTestId("claude-code-relay-bar-failed")).textContent).toBe(RELAY_FAILED_TEXT);
  });

  it("goes away when the relay opens, and comes back after it closes (re-checks directBlocked)", async () => {
    const { c, calls, fire } = stubClient({ directBlocked: async () => true });
    const { container } = render(<ClaudeCodeRelayButton relayBrowser client={c} />);
    await screen.findByTestId("claude-code-relay-bar");
    expect(calls.directBlocked).toBe(1);
    act(() => fire("open"));
    expect(container).toBeEmptyDOMElement();
    act(() => fire("closed"));
    await screen.findByTestId("claude-code-relay-bar");
    expect(calls.directBlocked).toBe(2);
  });

  it("closing re-check can hide it when direct calls now work; unsubscribes on unmount", async () => {
    let blocked = true;
    const { c, fire, listeners } = stubClient({ directBlocked: async () => blocked });
    const view = render(<ClaudeCodeRelayButton relayBrowser client={c} />);
    await screen.findByTestId("claude-code-relay-bar");
    blocked = false;
    act(() => fire("closed"));
    await waitFor(() => expect(screen.queryByTestId("claude-code-relay-bar")).not.toBeInTheDocument());
    view.unmount();
    expect(listeners.size).toBe(0);
  });
});

const UA = {
  safari26Mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
  chromeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
  edgeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0",
  firefoxMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0",
  operaMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 OPR/115.0.0.0",
  iosSafari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  iosChrome: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/130.0.6723.90 Mobile/15E148 Safari/604.1",
};

describe("isRelayBrowser", () => {
  it.each([
    ["Safari 26 macOS", UA.safari26Mac, true],
    ["iOS Safari", UA.iosSafari, true],
    ["Chrome macOS", UA.chromeMac, false],
    ["Edge", UA.edgeMac, false],
    ["Firefox", UA.firefoxMac, false],
    ["Opera", UA.operaMac, false],
    ["iOS Chrome (CriOS)", UA.iosChrome, false],
    ["empty", "", false],
  ])("%s", (_name, ua, want) => {
    expect(isRelayBrowser(ua)).toBe(want);
  });
});

describe("Safari-only wording follows the browser", () => {
  const original = navigator.userAgent;
  const setUA = (ua: string) => Object.defineProperty(navigator, "userAgent", { value: ua, configurable: true });
  afterEach(() => setUA(original));

  it("Safari UA (read from navigator): bar and step-3 block show", async () => {
    setUA(UA.safari26Mac);
    const user = userEvent.setup();
    const bar = stubClient({ directBlocked: async () => true });
    render(<ClaudeCodeRelayButton client={bar.c} />);
    await screen.findByTestId("claude-code-relay-bar");
    expect(bar.calls.directBlocked).toBe(1);
    const step = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect client={step.c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    expect(await screen.findByTestId("claude-code-relay")).toHaveTextContent(RELAY_OFFER_TEXT.replace("it). If", "it).If"));
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-allow-hint")).not.toBeInTheDocument();
  });

  it.each([
    ["Chrome", UA.chromeMac],
    ["Edge", UA.edgeMac],
    ["Firefox", UA.firefoxMac],
    ["Brave-like (Chrome UA plus Brave/)", UA.chromeMac + " Brave/1.70"],
  ])("%s: no bar, directBlocked never called, no step-3 relay block", async (_n, ua) => {
    setUA(ua);
    const user = userEvent.setup();
    const bar = stubClient({ directBlocked: async () => true });
    const { container } = render(<ClaudeCodeRelayButton client={bar.c} />);
    await act(async () => {});
    expect(container).toBeEmptyDOMElement();
    expect(bar.calls.directBlocked).toBe(0);
    act(() => bar.fire("closed"));
    await act(async () => {});
    expect(bar.calls.directBlocked).toBe(0);
    const step = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect client={step.c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await screen.findByTestId("claude-code-bridge-hint");
    expect(screen.getByTestId("claude-code-allow-hint")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-relay")).not.toBeInTheDocument();
  });

  it("Chrome UA, failed check: generic hint and allow hint show, no relay block", async () => {
    setUA(UA.chromeMac);
    const user = userEvent.setup();
    const step = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect client={step.c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    expect(await screen.findByTestId("claude-code-bridge-hint")).toHaveTextContent(commands.install);
    expect(screen.getByTestId("claude-code-allow-hint")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-relay")).not.toBeInTheDocument();
  });

  const STEPS_CHECK = [
    "In Brave's address bar, click the small icon with two sliders, at the far left just before this site's address.",
    "In the panel that opens, click Site settings at the bottom. It opens in a new tab.",
    "Scroll to the very bottom of that list and find Apps on device. (Not Local network, just above it: leave that one as it is.)",
    "Set Apps on device to Allow.",
    "Go back to this tab and click Check again.",
  ];
  const expectBraveStep3 = async () => {
    const hint = await screen.findByTestId("claude-code-bridge-hint");
    expect(hint).not.toHaveTextContent("If your browser asked");
    expect(screen.queryByTestId("claude-code-allow-hint")).not.toBeInTheDocument();
    const block = screen.getByTestId("claude-code-brave-steps");
    expect(block).toHaveTextContent("Brave: allow it once yourself. Brave does not ask.");
    const items = block.querySelectorAll("ol > li");
    expect(items).toHaveLength(5);
    expect(Array.from(items).map((li) => li.textContent)).toEqual(STEPS_CHECK);
    expect(screen.queryByTestId("claude-code-relay")).not.toBeInTheDocument();
  };

  it("Brave (override), failed check: the steps block (last step Check again), no generic Allow sentence", async () => {
    setUA(UA.chromeMac);
    const user = userEvent.setup();
    const step = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect braveBrowser client={step.c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    await expectBraveStep3();
  });

  it("Brave detected from navigator.brave (no prop): Brave sentence", async () => {
    setUA(UA.chromeMac);
    Object.defineProperty(navigator, "brave", { value: { isBrave: () => Promise.resolve(true) }, configurable: true });
    try {
      const user = userEvent.setup();
      const step = stubClient({ probe: async () => false });
      render(<ClaudeCodeConnect client={step.c} commands={commands} onConnected={() => {}} />);
      await toCodeBox(user);
      await expectBraveStep3();
    } finally {
      delete (navigator as unknown as { brave?: unknown }).brave;
    }
  });

  it("Chrome (braveBrowser={false}), failed check: the generic Allow sentence", async () => {
    setUA(UA.chromeMac);
    const user = userEvent.setup();
    const step = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect braveBrowser={false} client={step.c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    const hint = await screen.findByTestId("claude-code-allow-hint");
    expect(hint.textContent).toBe(
      "If your browser asked to let this page use apps on this device, choose Allow. If you chose Block, open the site settings (the icon left of the address) and allow it, then check again.",
    );
  });

  it("Safari (relay) with braveBrowser: relay block only, no hint", async () => {
    const user = userEvent.setup();
    const step = stubClient({ probe: async () => false });
    render(<ClaudeCodeConnect relayBrowser braveBrowser client={step.c} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    expect(await screen.findByTestId("claude-code-relay")).toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-allow-hint")).not.toBeInTheDocument();
    expect(screen.queryByTestId("claude-code-brave-steps")).not.toBeInTheDocument();
  });

  it("relayBrowser={false} overrides a Safari UA; relayBrowser={true} overrides a Chrome UA", async () => {
    setUA(UA.safari26Mac);
    const a = stubClient({ directBlocked: async () => true });
    const first = render(<ClaudeCodeRelayButton client={a.c} relayBrowser={false} />);
    await act(async () => {});
    expect(first.container).toBeEmptyDOMElement();
    expect(a.calls.directBlocked).toBe(0);
    first.unmount();
    setUA(UA.chromeMac);
    const b = stubClient({ directBlocked: async () => true });
    render(<ClaudeCodeRelayButton client={b.c} relayBrowser />);
    await screen.findByTestId("claude-code-relay-bar");
  });
});

describe("isBraveBrowser", () => {
  it("true for navigator.brave with an isBrave function", () => {
    expect(isBraveBrowser({ brave: { isBrave: () => Promise.resolve(true) } })).toBe(true);
  });
  it("false for {}, a brave object without isBrave, and null", () => {
    expect(isBraveBrowser({})).toBe(false);
    expect(isBraveBrowser({ brave: {} })).toBe(false);
    expect(isBraveBrowser(null)).toBe(false);
  });
  it("false with no argument in jsdom (no navigator.brave)", () => {
    expect(isBraveBrowser()).toBe(false);
    expect(isBraveBrowser(undefined)).toBe(false);
  });
  it("false when reading throws", () => {
    const nav = {
      get brave(): never {
        throw new Error("no");
      },
    };
    expect(isBraveBrowser(nav)).toBe(false);
  });
});

describe("<ClaudeCodeConnect> Windows tab", () => {
  const tab = (n: "mac" | "windows" | "linux") => screen.getByTestId(`claude-code-tab-${n}`);
  const renderWin = async (extra: { supportEmail?: string } = {}) => {
    const user = userEvent.setup();
    render(<ClaudeCodeConnect relayBrowser={false} braveBrowser={false} client={client()} commands={commands} onConnected={() => {}} {...extra} />);
    await user.click(tab("windows"));
    return user;
  };
  const EARLY = "If something does not work, write to support@gilb.com and we will help.";

  // Spec: GilbApp.Onboarding.Step.WindowsNotice — the Windows notice is only the line on where to write, as ordinary text.
  // Wrong reading: the line stays bold, or follows a sentence that Windows is new or that it works.
  it("opens with the help line, not bold, with a mailto link when the host gives an address", async () => {
    await renderWin({ supportEmail: "support@gilb.com" });
    const panel = screen.getByRole("tabpanel");
    const early = within(panel).getByTestId("claude-code-windows-early");
    expect(early.textContent).toBe(EARLY);
    expect(early.querySelector("strong, b")).toBeNull();
    expect(panel.firstElementChild).toBe(early);
    expect(screen.getByTestId("claude-code-windows-request")).toHaveAttribute("href", "mailto:support@gilb.com?subject=Claude%20Code%20on%20Windows");
  });

  // Spec: GilbApp.Onboarding.Step.WindowsNotice — without an address the line says "ask us".
  // Wrong reading: without an address the old sentences about testing remain, or the line goes.
  it("without an address the notice has no link and no host", async () => {
    await renderWin();
    expect(screen.getByTestId("claude-code-windows-early").textContent).toBe(
      "If something does not work, ask us and we will help.",
    );
    expect(screen.queryByTestId("claude-code-windows-request")).not.toBeInTheDocument();
  });

  it("section 1 has the exact Windows texts and says PowerShell, never Terminal", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<ClaudeCodeConnect relayBrowser={false} braveBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await user.click(tab("windows"));
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(screen.getByTestId("claude-code-windows-browser").textContent).toBe("Use Chrome on Windows. Edge and Brave use the same engine as Chrome but have not been tried on Windows yet.");
    expect(screen.getByTestId("claude-code-windows-open").textContent).toBe("You will paste commands into PowerShell. To open it: press the Windows key, type PowerShell, and press Enter.");
    expect(one).toHaveTextContent("Claude Code for Windows, signed in with your Claude subscription. If it is missing, paste this in PowerShell:");
    expect(screen.getByTestId("claude-code-install-claude").textContent).toBe(CLAUDE_INSTALL_WINDOWS);
    expect(one).toHaveTextContent("When it finishes, open a new PowerShell window and sign in:");
    expect(within(one).getByRole("link", { name: "Or see Anthropic's setup page" })).toHaveAttribute("href", "https://code.claude.com/docs/en/setup");
    expect(one).toHaveTextContent("Node.js 18 or newer, the free program that runs the bridge. To check, type this in PowerShell; it should show v18 or higher:");
    expect(one).toHaveTextContent("If it is missing, paste this in PowerShell:");
    expect(one).toHaveTextContent("Then close and reopen PowerShell and check again with node --version. Or get it from nodejs.org (choose the LTS Windows installer).");
    expect(screen.getByTestId("claude-code-node-install").textContent).toBe("winget install OpenJS.NodeJS.LTS");
    expect(within(one).getByRole("link", { name: "nodejs.org" })).toHaveAttribute("href", "https://nodejs.org");
    await user.click(within(one).getByRole("button", { name: "Copy Node install command" }));
    expect(writeText).toHaveBeenLastCalledWith("winget install OpenJS.NodeJS.LTS");
    expect(one).toHaveTextContent("It is billed to your Claude subscription, and your turns stay on your computer.");
    expect(screen.getByTestId("claude-code-windows-allow").textContent).toBe("When you pair, Chrome may ask to use apps on this device. Choose Allow.");
    expect(screen.queryByTestId("claude-code-supported-browsers")).not.toBeInTheDocument();
    expect(screen.getByRole("tabpanel")).not.toHaveTextContent("Terminal");
    await user.click(within(one).getByRole("button", { name: "Copy sign-in command" }));
    expect(writeText).toHaveBeenCalledWith(CLAUDE_LOGIN);
    await user.click(within(one).getByRole("button", { name: "Copy Claude Code install command" }));
    expect(writeText).toHaveBeenLastCalledWith(CLAUDE_INSTALL_WINDOWS);
  });

  it("section 2 shows the Windows install and start commands, and Copy copies them", async () => {
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await user.click(tab("windows"));
    const two = screen.getByRole("group", { name: "2 · Start the bridge on your computer" });
    expect(two).toHaveTextContent("Always On");
    expect(two).not.toHaveTextContent("Option Always On");
    expect(two).toHaveTextContent("Paste this once in PowerShell. It starts by itself each time you log in.");
    expect(two).not.toHaveTextContent("Option One Session");
    expect(screen.queryByTestId("claude-code-command")).not.toBeInTheDocument();
    await user.click(screen.getByTestId("claude-code-rescue"));
    expect(two).toHaveTextContent("Option One Session");
    expect(two).toHaveTextContent("Paste this in PowerShell and keep that window open. It shows your pairing code.");
    expect(screen.getByTestId("claude-code-install-command").textContent).toBe(commands.windows.install);
    expect(screen.getByTestId("claude-code-command").textContent).toBe(commands.windows.start);
    expect(two).not.toHaveTextContent("&&");
    await user.click(screen.getByTestId("claude-code-install-copy"));
    expect(writeText).toHaveBeenCalledWith(commands.windows.install);
  });

  it("section 3 has the Windows code lines and the exact node note", async () => {
    const user = await renderWin();
    fetchMock.mockResolvedValue(json(200, { bridge: "gilb-claude-code-bridge" }));
    await toCodeBox(user);
    const three = screen.getByRole("group", { name: "3 · Enter your pairing code" });
    expect(three).toHaveTextContent("Get your code by pasting this in PowerShell.");
    expect(screen.getByTestId("claude-code-code-command").textContent).toBe(commands.windows.code);
    expect(screen.getByTestId("claude-code-node-note").textContent).toBe("Type it exactly, starting with node.");
    expect(three).not.toHaveTextContent("Option One Session");
  });

  it("Windows: the rescue line brings back the One Session line in part 3", async () => {
    const user = await renderWin();
    await user.click(screen.getByTestId("claude-code-rescue"));
    fetchMock.mockResolvedValue(json(200, { bridge: "gilb-claude-code-bridge" }));
    await toCodeBox(user);
    expect(screen.getByRole("group", { name: "3 · Enter your pairing code" })).toHaveTextContent("Option One Session: the code is shown in the PowerShell window.");
  });

  it("not reachable: says PowerShell window, shows the Windows start command and the Allow hint", async () => {
    const user = await renderWin();
    fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    await toCodeBox(user);
    const hint = await screen.findByTestId("claude-code-bridge-hint");
    expect(hint).toHaveTextContent("Not reachable on this computer yet. Paste the Always On line in PowerShell again, then check again.");
    expect(hint).toHaveTextContent(commands.windows.install);
    expect(hint.textContent).not.toContain("&&");
    expect(hint).toContainElement(screen.getByTestId("claude-code-allow-hint"));
    expect(screen.getByTestId("claude-code-windows-early")).toBeInTheDocument();
  });

  it("the Mac and Linux tabs show no Windows text and keep the Mac commands", async () => {
    const user = userEvent.setup();
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    expect(screen.getByTestId("claude-code-install-command").textContent).toBe(commands.install);
    expect(screen.queryByTestId("claude-code-windows-early")).not.toBeInTheDocument();
    await user.click(tab("linux"));
    expect(screen.getByTestId("claude-code-command").textContent).toBe(commands.start);
    expect(screen.getByRole("tabpanel")).not.toHaveTextContent("PowerShell");
  });
});

describe("<ClaudeCodeConnect> first screen has no code command (GP3)", () => {
  it.each(["mac", "windows", "linux"] as const)("%s: no --code command, no node note, no One Session code line; the orange button is there", async (sys) => {
    const user = userEvent.setup();
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await user.click(screen.getByTestId(`claude-code-tab-${sys}`));
    const steps = screen.getByTestId("claude-code-steps");
    expect(screen.queryByTestId("claude-code-code-command")).not.toBeInTheDocument();
    expect(steps).not.toHaveTextContent("--code");
    expect(steps).not.toHaveTextContent("Type it exactly");
    expect(steps).not.toHaveTextContent("Option One Session: the code is shown");
    expect(screen.getByRole("heading", { name: "3 · Enter your pairing code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /I've started it, enter code/ })).toBeInTheDocument();
  });

  it.each([
    ["mac", "Type it exactly, starting with node."],
    ["windows", "Type it exactly, starting with node."],
  ] as const)("%s: the code screen has the code command and the note, and the One Session line only after the rescue line", async (sys, note) => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(json(200, { bridge: "gilb-claude-code-bridge" }));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await user.click(screen.getByTestId(`claude-code-tab-${sys}`));
    await user.click(screen.getByTestId("claude-code-rescue"));
    await toCodeBox(user);
    const three = screen.getByRole("group", { name: "3 · Enter your pairing code" });
    expect(screen.getByTestId("claude-code-code-command")).toHaveTextContent("--code");
    expect(three).toHaveTextContent(note);
    expect(three).toHaveTextContent("Option One Session: the code is shown in the");
  });

  it("the rescue line is on the Mac and Windows tabs and never on Linux, where both options always show", async () => {
    const user = userEvent.setup();
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    expect(screen.getByTestId("claude-code-rescue")).toBeInTheDocument();
    await user.click(screen.getByTestId("claude-code-tab-windows"));
    expect(screen.getByTestId("claude-code-rescue")).toBeInTheDocument();
    await user.click(screen.getByTestId("claude-code-tab-linux"));
    expect(screen.queryByTestId("claude-code-rescue")).not.toBeInTheDocument();
    expect(screen.getByTestId("claude-code-command")).toBeInTheDocument();
    expect(screen.getByTestId("claude-code-install-command")).toBeInTheDocument();
  });

  it("linux: the code screen has the code command and both option lines, with no Mac sentence", async () => {
    const user = userEvent.setup();
    fetchMock.mockResolvedValue(json(200, { bridge: "gilb-claude-code-bridge" }));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await user.click(screen.getByTestId("claude-code-tab-linux"));
    await toCodeBox(user);
    const three = screen.getByRole("group", { name: "3 · Enter your pairing code" });
    expect(three).toHaveTextContent("Option Always On: get your code by pasting this in terminal.");
    expect(three).toHaveTextContent("Option One Session: the code is shown in the terminal window.");
    expect(within(three).getByTestId("claude-code-code-command")).toHaveTextContent(commands.code);
    expect(three).toHaveTextContent("Type it exactly, starting with node.");
    expect(three).not.toHaveTextContent("Mac");
  });
});

describe("<ClaudeCodeConnect> the pairing code field (GP3)", () => {
  async function open(sentSecret = true) {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async (url: string) => (String(url).endsWith("/v1/hello") ? json(200, { bridge: "gilb-claude-code-bridge" }) : json(200, sentSecret ? { secret: "sec" } : { error: "no" })));
    render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
    await toCodeBox(user);
    const field = (await screen.findByLabelText("Pairing code")) as HTMLInputElement;
    return { user, field, pair: () => screen.getByRole("button", { name: "Pair" }) };
  }
  const sent = () => {
    const call = fetchMock.mock.calls.find((x) => String(x[0]).endsWith("/v1/pair"));
    return call ? (JSON.parse(String((call[1] as RequestInit).body)) as { code: string }).code : undefined;
  };

  it("is made for ABC-DEF: placeholder, maxLength 9, label, one-time-code, characters, centred and narrow", async () => {
    const { field } = await open();
    expect(field).toHaveAttribute("placeholder", "ABC-DEF");
    expect(field).toHaveAttribute("maxlength", "9");
    expect(field).toHaveAttribute("autocapitalize", "characters");
    expect(field).toHaveAttribute("autocomplete", "one-time-code");
    expect(field).toHaveAttribute("inputmode", "text");
    expect(field).toHaveAttribute("spellcheck", "false");
    expect(field).toHaveClass("gcc-input--code");
  });

  it("the field's CSS is narrow (ch units), centred, letter-spaced, monospace, and Pair follows it on the same line", async () => {
    const css = (await import("node:fs")).readFileSync(`${process.cwd()}/src/claude-code.css`, "utf8");
    const rule = css.match(/\.gcc-input--code \{[^}]*\}/)![0];
    expect(rule).toMatch(/width:\s*\d+ch/);
    expect(rule).toMatch(/flex:\s*none/);
    expect(rule).toMatch(/text-align:\s*center/);
    expect(rule).toMatch(/letter-spacing:\s*0\.15em/);
    expect(css).toMatch(/\.gcc-input \{[^}]*ui-monospace/);
    const { field, pair } = await open();
    expect(field.nextElementSibling).toBe(pair());
  });

  it("typing lower case shows upper case; abc-de keeps Pair off; abc-def turns it on", async () => {
    const { user, field, pair } = await open();
    await user.type(field, "abc-de");
    expect(field).toHaveValue("ABC-DE");
    expect(pair()).toBeDisabled();
    await user.type(field, "f");
    expect(field).toHaveValue("ABC-DEF");
    expect(pair()).toBeEnabled();
  });

  it("pasting ' abc def ' and 'ABCDEF' turns Pair on", async () => {
    const { user, field, pair } = await open();
    await user.click(field);
    await user.paste(" abc def ");
    expect(pair()).toBeEnabled();
    await user.clear(field);
    await user.paste("ABCDEF");
    expect(field).toHaveValue("ABCDEF");
    expect(pair()).toBeEnabled();
  });

  it("a character outside the alphabet (1) keeps Pair off", async () => {
    const { user, field, pair } = await open();
    await user.type(field, "ABC-DE1");
    expect(pair()).toBeDisabled();
    await user.clear(field);
    await user.type(field, "ABC-DE0");
    expect(pair()).toBeDisabled();
  });

  it("a long paste is cut at 9 characters", async () => {
    const { user, field } = await open();
    await user.click(field);
    await user.paste("ABCDEFGHJKLMN");
    expect(field).toHaveValue("ABCDEFGHJ");
  });

  it("Pair sends for abc-def what it sent before for ABC-DEF, and for a pasted ' abc def ' the same letters without spaces", async () => {
    const a = await open();
    await a.user.type(a.field, "abc-def");
    await a.user.click(a.pair());
    await vi.waitFor(() => expect(sent()).toBe("ABC-DEF"));
  });

  it("pasted ' abc def ' is sent as ABCDEF", async () => {
    const a = await open();
    await a.user.click(a.field);
    await a.user.paste(" abc def ");
    await a.user.click(a.pair());
    await vi.waitFor(() => expect(sent()).toBe("ABCDEF"));
  });
});
