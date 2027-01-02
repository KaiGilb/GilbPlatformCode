// Step 07 (GilbApp.Onboarding.Step.ConnectWindowHelps), window points 1 to 7: the Connect window helps a person who is stuck.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { bridgeCommands, createClaudeCodeClient } from "@kaigilb/gilbplatformcode-claude-code-client";
import { AUTO_LOOK_DELAYS_MS, AUTO_LOOK_STOPPED, CLAUDE_INSTALL_UNIX, ClaudeCodeConnect, GOOD_INSTALL_WORDS, MAC_OPEN_TERMINAL, mayLookAgain } from "./ClaudeCodeConnect";

const commands = bridgeCommands({ origin: "https://app.example.com", basePath: "/", allowOrigin: "https://app.example.com" });
const tab = (id: string) => screen.getByTestId(`claude-code-tab-${id}`);

/** A client whose probe the test controls. `answers` is read at every call. */
function stub(probe: () => Promise<boolean>) {
  const c = createClaudeCodeClient({ principal: "https://pelle.example/base", platformOrigin: "https://gilb.com", bridgeUrl: "http://127.0.0.1:47821", getAuthHeaders: async () => ({}) });
  const calls = { probe: 0 };
  c.probe = async () => {
    calls.probe++;
    return probe();
  };
  return { c, calls };
}
const mount = (c: ReturnType<typeof stub>["c"], props: Record<string, unknown> = {}) =>
  render(<ClaudeCodeConnect relayBrowser={false} client={c} commands={commands} onConnected={() => {}} {...props} />);
const toCode = async () => {
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: /I've started it/ })));
};
const settle = async (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
function setHidden(h: boolean) {
  Object.defineProperty(document, "hidden", { value: h, configurable: true });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  Object.defineProperty(document, "hidden", { value: false, configurable: true });
  Object.defineProperty(navigator, "permissions", { value: undefined, configurable: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("point 1: the hint when the bridge does not answer", () => {
  it("names the Always On line first, and shows no One Session line when the person was only shown Always On", async () => {
    const { c } = stub(async () => false);
    mount(c);
    await toCode();
    const hint = (await settle(), screen.getByTestId("claude-code-bridge-hint"));
    expect(hint).toHaveTextContent("Paste the Always On line in Terminal again");
    expect(screen.getByTestId("claude-code-hint-install").textContent).toBe(commands.install);
    expect(hint).not.toHaveTextContent(commands.start);
    expect(hint).not.toHaveTextContent("One Session");
    expect(hint).not.toHaveTextContent("window is still open");
  });
  it("shows the One Session line and the keep-open words only after the person opened One Session", async () => {
    const { c } = stub(async () => false);
    mount(c);
    fireEvent.click(screen.getByTestId("claude-code-rescue"));
    await toCode();
    const hint = (await settle(), screen.getByTestId("claude-code-bridge-hint"));
    expect(hint).toHaveTextContent("Paste the Option Always On line in Terminal again");
    expect(screen.getByTestId("claude-code-hint-one-session").textContent).toBe("If you use Option One Session, keep its Terminal window open.");
    expect(hint).not.toHaveTextContent(commands.start); // one full command in the hint, never two
  });
  it("Linux shows both, the Codex setup gets the same hint, Windows names PowerShell", async () => {
    const lin = stub(async () => false);
    const a = mount(lin.c);
    fireEvent.click(tab("linux"));
    await toCode();
    expect((await settle(), screen.getByTestId("claude-code-hint-one-session"))).toHaveTextContent("keep its terminal window open");
    expect(screen.getByTestId("claude-code-bridge-hint")).not.toHaveTextContent(commands.start); // Linux: one full command in the hint
    expect(screen.getAllByTestId("claude-code-hint-install")).toHaveLength(1);
    a.unmount();
    const cx = stub(async () => false);
    mount(cx.c, { engine: "codex" });
    await toCode();
    expect((await settle(), screen.getByTestId("claude-code-bridge-hint"))).toHaveTextContent("Paste the Always On line in Terminal again");
    expect(screen.queryByTestId("claude-code-hint-one-session")).not.toBeInTheDocument();
  });
  it("Safari-family browsers get no hint (they use the bridge window)", async () => {
    const { c } = stub(async () => false);
    mount(c, { relayBrowser: true });
    await toCode();
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
  });
});

describe("point 2: a way back from the code screen", () => {
  it("goes back to steps 1 and 2 and keeps the code already typed", async () => {
    const { c } = stub(async () => false);
    mount(c);
    await toCode();
    fireEvent.change(screen.getByLabelText("Pairing code"), { target: { value: "abc-def" } });
    fireEvent.click(screen.getByTestId("claude-code-back-to-steps"));
    expect(screen.getByRole("group", { name: "1 · Before you start" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "2 · Start the bridge on your computer" })).toBeInTheDocument();
    await toCode();
    expect((screen.getByLabelText("Pairing code") as HTMLInputElement).value).toBe("ABC-DEF");
  });
});

describe("point 3: looking again by itself", () => {
  it("looks again every few seconds while the bridge does not answer, and stops for good once it answers", async () => {
    let up = false;
    const { c, calls } = stub(async () => up);
    mount(c);
    await toCode();
    await settle();
    expect(calls.probe).toBe(1);
    await settle(AUTO_LOOK_DELAYS_MS[0]!);
    expect(calls.probe).toBe(2);
    up = true;
    await settle(AUTO_LOOK_DELAYS_MS[1]!);
    expect(calls.probe).toBe(3);
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
    await settle(120000);
    expect(calls.probe).toBe(3);
  });
  it("stops when the window closes", async () => {
    const { c, calls } = stub(async () => false);
    const r = mount(c);
    await toCode();
    await settle(AUTO_LOOK_DELAYS_MS[0]!);
    const seen = calls.probe;
    r.unmount();
    await settle(120000);
    expect(calls.probe).toBe(seen);
  });
  it("does not look while the page is hidden, and looks again when it is shown", async () => {
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle();
    setHidden(true);
    await settle(120000);
    expect(calls.probe).toBe(1);
    setHidden(false);
    await settle(AUTO_LOOK_DELAYS_MS[0]!);
    expect(calls.probe).toBe(2);
  });
  it("never has two looks out at once (a look that does not return)", async () => {
    const { c, calls } = stub(() => new Promise<boolean>(() => {}));
    mount(c);
    await toCode();
    await settle(600000);
    expect(calls.probe).toBe(1);
  });
  it("a slow look inside the loop stops the loop and leaves the stopped line; Check again still works", async () => {
    let n = 0;
    let up = false;
    const { c, calls } = stub(async () => {
      n++;
      if (n >= 2 && n < 4) await new Promise((r) => setTimeout(r, 6000)); // the look of the loop is slow
      return up;
    });
    mount(c);
    await toCode();
    await settle(AUTO_LOOK_DELAYS_MS[0]!);
    await settle(7000);
    expect(screen.getByTestId("claude-code-auto-state")).toHaveTextContent(AUTO_LOOK_STOPPED);
    const seen = calls.probe;
    await settle(300000);
    expect(calls.probe).toBe(seen);
    expect(screen.getByTestId("claude-code-recheck")).toBeInTheDocument();
    up = true;
    fireEvent.click(screen.getByTestId("claude-code-recheck"));
    await settle(7000);
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
  });
  it("makes at most one look per delay and stops after the last one", async () => {
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle(3_600_000);
    expect(calls.probe).toBe(1 + AUTO_LOOK_DELAYS_MS.length);
    expect(screen.getByTestId("claude-code-auto-state")).toHaveTextContent(AUTO_LOOK_STOPPED);
  });
  it("looks by itself when the permission is granted, or when the browser does not know the names", async () => {
    Object.defineProperty(navigator, "permissions", { value: { query: vi.fn(async () => ({ state: "granted" })) }, configurable: true });
    expect(await mayLookAgain()).toBe(true);
    Object.defineProperty(navigator, "permissions", { value: { query: vi.fn(async () => { throw new TypeError("unknown name"); }) }, configurable: true });
    expect(await mayLookAgain()).toBe(true);
    expect(await mayLookAgain({ permissions: { query: async () => ({ state: "denied" }) } })).toBe(false);
  });
  it("Safari-family browsers are never looked at by themselves", async () => {
    const { c, calls } = stub(async () => false);
    mount(c, { relayBrowser: true });
    await toCode();
    await settle(600000);
    expect(calls.probe).toBe(1);
  });
});

describe("point 4: what a good install looks like, and the Terminal message first", () => {
  it("says the first words of a good install under the Always On line; the read-the-message line shows only after the button is pressed", () => {
    const { c } = stub(async () => false);
    mount(c);
    const two = screen.getByRole("group", { name: "2 · Start the bridge on your computer" });
    expect(within(two).getByTestId("claude-code-good-install").textContent).toBe(`When it works, Terminal first says: ${GOOD_INSTALL_WORDS}.`);
    expect(GOOD_INSTALL_WORDS).toBe("Always-on bridge installed");
    expect(within(two).queryByTestId("claude-code-rescue-note")).not.toBeInTheDocument();
    fireEvent.click(within(two).getByRole("button", { name: "Always On did not install?" }));
    expect(screen.getByTestId("claude-code-rescue-note").textContent).toBe("Read the message in Terminal first: it says what is wrong.");
    // G5: the note stands above the options.
    const note = screen.getByTestId("claude-code-rescue-note");
    const opt = screen.getByTestId("claude-code-install-command");
    expect(note.compareDocumentPosition(opt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe("point 5: the line that installs Claude Code, and how to open Terminal", () => {
  it.each(["mac", "linux"] as const)("%s shows the install line before the sign-in line", (sys) => {
    const { c } = stub(async () => false);
    mount(c);
    fireEvent.click(tab(sys));
    expect(CLAUDE_INSTALL_UNIX).toBe("curl -fsSL https://claude.ai/install.sh | bash");
    const install = screen.getByTestId("claude-code-install-claude");
    expect(install.textContent).toBe(CLAUDE_INSTALL_UNIX);
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(one.textContent!.indexOf(CLAUDE_INSTALL_UNIX)).toBeLessThan(one.textContent!.indexOf("claude auth login"));
  });
  it("the Mac tab says how to open Terminal; Linux and Windows do not get the Mac sentence", () => {
    const { c } = stub(async () => false);
    mount(c);
    fireEvent.click(tab("mac"));
    expect(screen.getByTestId("claude-code-mac-open").textContent).toBe(MAC_OPEN_TERMINAL);
    fireEvent.click(tab("linux"));
    expect(screen.queryByTestId("claude-code-mac-open")).not.toBeInTheDocument();
    fireEvent.click(tab("windows"));
    expect(screen.queryByTestId("claude-code-mac-open")).not.toBeInTheDocument();
  });
  it("Windows shows Anthropic's PowerShell line, not the curl line, and the Codex setup does not get the Claude line", () => {
    const { c } = stub(async () => false);
    const a = mount(c);
    fireEvent.click(tab("windows"));
    expect(screen.getByTestId("claude-code-install-claude").textContent).toBe("irm https://claude.ai/install.ps1 | iex");
    expect(screen.queryByText(CLAUDE_INSTALL_UNIX)).not.toBeInTheDocument();
    a.unmount();
    mount(c, { engine: "codex" });
    expect(screen.queryByTestId("claude-code-install-claude")).not.toBeInTheDocument();
  });
});

describe("point 6: Linux says truthfully what the Always On install needs", () => {
  it("says Always On needs bubblewrap and socat and does not install without them, and One Session starts without them", () => {
    const { c } = stub(async () => false);
    mount(c);
    fireEvent.click(tab("linux"));
    const p = screen.getByTestId("claude-code-linux-sandbox").textContent!;
    expect(p).toContain("First install three small programs. Option Always On does not install without them.");
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    expect(one).toHaveTextContent("Option One Session starts without them: chat works, but code chats stop.");
    expect(one).not.toHaveTextContent("Without them chat works");
  });
});

describe("point 7: Option is said only where there are two ways", () => {
  it("Mac and Windows say Always On alone; Linux says Option Always On and Option One Session", () => {
    const { c } = stub(async () => false);
    mount(c);
    for (const sys of ["mac", "windows"]) {
      fireEvent.click(tab(sys));
      expect(screen.getByRole("tabpanel").textContent).not.toContain("Option");
    }
    fireEvent.click(tab("linux"));
    const panel = screen.getByRole("tabpanel");
    expect(panel).toHaveTextContent("Option Always On");
    expect(panel).toHaveTextContent("Option One Session");
  });
  it("the code screen and the Safari step do not say Option on the Mac", async () => {
    const { c } = stub(async () => false);
    mount(c, { relayBrowser: true });
    expect(screen.getByRole("tabpanel").textContent).not.toContain("Option");
    await toCode();
    expect(screen.getByRole("tabpanel").textContent).not.toContain("Option");
  });
});
