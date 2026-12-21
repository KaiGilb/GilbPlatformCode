// Repairs after the real-browser test of 524922eb (F1, F2, F3, F5, F7): three states of the hint, looking that follows the browser's permission, one short red line.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { ClaudeCodeBridgeError, bridgeCommands, createClaudeCodeClient } from "@kaigilb/gilbplatformcode-claude-code-client";
import { ACCESS_DENIED, ACCESS_PROMPT, BRIDGE_DOWN_LINE, BRIDGE_DOWN_LINE_RELAY, ClaudeCodeConnect, accessOf, readLocalAccess } from "./ClaudeCodeConnect";

const commands = bridgeCommands({ origin: "https://app.example.com", basePath: "/", allowOrigin: "https://app.example.com" });

/** A PermissionStatus the test can change: it fires "change" like the browser does. */
function status(state: string) {
  const ls = new Set<() => void>();
  return {
    state,
    addEventListener: (_t: string, f: () => void) => void ls.add(f),
    removeEventListener: (_t: string, f: () => void) => void ls.delete(f),
    set(s: string) {
      this.state = s;
      ls.forEach((f) => f());
    },
    listeners: ls,
  };
}
function permissions(st: ReturnType<typeof status>, names: string[] = ["local-network-access"]) {
  const query = vi.fn(async (d: { name: string }) => {
    if (!names.includes(d.name)) throw new TypeError("unknown permission name");
    return st;
  });
  Object.defineProperty(navigator, "permissions", { value: { query }, configurable: true });
  return query;
}
function stub(probe: () => Promise<boolean>) {
  const c = createClaudeCodeClient({ principal: "https://pelle.example/base", platformOrigin: "https://gilb.com", bridgeUrl: "http://127.0.0.1:47821", getAuthHeaders: async () => ({}) });
  const calls = { probe: 0 };
  c.probe = async () => {
    calls.probe++;
    return probe();
  };
  return { c, calls };
}
const mount = (c: ReturnType<typeof stub>["c"], props: Record<string, unknown> = {}, onError?: (m: string | null) => void) =>
  render(<ClaudeCodeConnect relayBrowser={false} braveBrowser={false} client={c} commands={commands} onConnected={() => {}} {...(onError ? { onError } : {})} {...props} />);
const toCode = async () => void (await act(async () => void fireEvent.click(screen.getByRole("button", { name: /I've started it/ }))));
const settle = async (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const hint = () => screen.getByTestId("claude-code-bridge-hint");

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

describe("F1 and F5: three states, three texts", () => {
  it("prompt: says to choose Allow in the browser's question, shows no paste line, and makes no look by itself", async () => {
    const st = status("prompt");
    permissions(st);
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle();
    expect(screen.getByTestId("claude-code-access-prompt").textContent).toBe(`${ACCESS_PROMPT} No question? Paste the Always On line in Terminal again, then press Check again.`);
    expect(ACCESS_PROMPT).toBe("Your browser may be asking whether this page can use apps on this device. Choose Allow.");
    expect(screen.getByTestId("claude-code-hint-install").textContent).toBe(commands.install);
    await settle(600000);
    expect(calls.probe).toBe(1); // only the press of "I've started it, enter code"
  });
  it("after Allow (the permission becomes granted) the window looks, at once, and goes on looking; nothing says it stopped", async () => {
    const st = status("prompt");
    permissions(st);
    let up = false;
    const { c, calls } = stub(async () => up);
    mount(c);
    await toCode();
    await settle();
    await act(async () => st.set("granted"));
    await settle(400);
    expect(calls.probe).toBe(2); // the look that follows the Allow
    expect(screen.getByTestId("claude-code-bridge-hint")).toHaveTextContent("Paste the Always On line in Terminal again");
    expect(screen.getByTestId("claude-code-auto-state").textContent).toBe("This window looks again by itself.");
    up = true;
    await settle(4500);
    expect(calls.probe).toBe(3);
    expect(screen.queryByTestId("claude-code-bridge-hint")).not.toBeInTheDocument();
  });
  it("denied: only the site-settings advice, no paste line; Check again is still there", async () => {
    permissions(status("denied"));
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle();
    expect(hint().textContent).toBe(ACCESS_DENIED);
    expect(ACCESS_DENIED).toBe("This site is not allowed to use apps on this device. Open the site settings (the icon left of the address), allow it, then press Check again.");
    expect(hint()).not.toHaveTextContent("Paste");
    expect(hint()).not.toHaveTextContent(commands.install);
    expect(screen.getByTestId("claude-code-recheck")).toBeInTheDocument();
    await settle(600000);
    expect(calls.probe).toBe(1);
  });
  it("withdrawn while looking: no look is made after the change, even one already waiting; the prompt text comes back; Allow again starts it", async () => {
    const st = status("granted");
    permissions(st);
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle(4000);
    expect(calls.probe).toBe(2);
    await act(async () => st.set("prompt"));
    await settle(600000);
    expect(calls.probe).toBe(2);
    expect(hint().textContent).toContain(ACCESS_PROMPT);
    await act(async () => st.set("granted"));
    await settle(400);
    expect(calls.probe).toBe(3);
  });
  it("the state is read again before every look: a change that sends no event still stops the look", async () => {
    const st = status("granted");
    permissions(st);
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle();
    st.state = "prompt"; // no "change" event reaches the window
    await settle(600000);
    expect(calls.probe).toBe(1);
  });
  it("granted to denied stops the looking and shows the settings advice", async () => {
    const st = status("granted");
    permissions(st);
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle(4000);
    await act(async () => st.set("denied"));
    expect(hint().textContent).toBe(ACCESS_DENIED);
    const seen = calls.probe;
    await settle(600000);
    expect(calls.probe).toBe(seen);
  });
  it("unknown to the browser (no permissions object, or names it does not know): the paste line, and looking by itself", async () => {
    const { c, calls } = stub(async () => false);
    mount(c);
    await toCode();
    await settle(4000);
    expect(hint()).toHaveTextContent("Paste the Always On line in Terminal again");
    expect(calls.probe).toBe(2);
    cleanupPerm();
    expect(accessOf([])).toBe("unknown");
    expect(accessOf([{ state: "granted" }])).toBe("granted");
    expect(accessOf([{ state: "granted" }, { state: "prompt" }])).toBe("prompt");
    expect(accessOf([{ state: "prompt" }, { state: "denied" }])).toBe("denied");
  });
  it("leaves its change listeners behind when the window closes", async () => {
    const st = status("granted");
    permissions(st);
    const { c } = stub(async () => false);
    const r = mount(c);
    await toCode();
    await settle();
    expect(st.listeners.size).toBe(1);
    r.unmount();
    expect(st.listeners.size).toBe(0);
  });
});
function cleanupPerm() {
  Object.defineProperty(navigator, "permissions", { value: undefined, configurable: true });
}

describe("F2: one short red line when the bridge did not answer", () => {
  it("shows a line that points to the hint, not the client's text with a start command", async () => {
    const errors: Array<string | null> = [];
    const { c } = stub(async () => false);
    c.pair = async () => {
      throw new ClaudeCodeBridgeError(0, "The bridge is not running. Start it with: node x.mjs --port 1 --state-dir y");
    };
    mount(c, {}, (m) => void errors.push(m));
    await toCode();
    fireEvent.change(screen.getByLabelText("Pairing code"), { target: { value: "ABC-DEF" } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Pairing code").closest("form")!));
    expect(errors.at(-1)).toBe(BRIDGE_DOWN_LINE);
    expect(BRIDGE_DOWN_LINE).toBe("The bridge did not answer. See the hint above.");
    expect(hint()).toBeInTheDocument();
  });
  it("another failure (a wrong code) still shows the client's own text", async () => {
    const errors: Array<string | null> = [];
    const { c } = stub(async () => true);
    c.pair = async () => {
      throw new ClaudeCodeBridgeError(401, "That code is not right.");
    };
    mount(c, {}, (m) => void errors.push(m));
    await toCode();
    fireEvent.change(screen.getByLabelText("Pairing code"), { target: { value: "ABC-DEF" } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Pairing code").closest("form")!));
    expect(errors.at(-1)).toBe("That code is not right.");
  });
});

describe("F3: after the Claude Code install line, a new Terminal window", () => {
  it.each(["mac", "linux"] as const)("%s says to open a new Terminal window before signing in (the setup page says so)", (sys) => {
    const { c } = stub(async () => false);
    mount(c);
    fireEvent.click(screen.getByTestId(`claude-code-tab-${sys}`));
    const one = screen.getByRole("group", { name: "1 · Before you start" });
    const t = one.textContent!;
    expect(t).toContain(sys === "mac" ? "When it finishes, open a new Terminal window and sign in:" : "When it finishes, open a new terminal window and sign in:");
    expect(t.indexOf("open a new")).toBeLessThan(t.indexOf("claude auth login"));
    expect(t.indexOf("curl -fsSL")).toBeLessThan(t.indexOf("open a new"));
  });
});

describe("F7: the line in the hint has a Copy button", () => {
  it("copies the Always On line", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { c } = stub(async () => false);
    mount(c);
    await toCode();
    await settle();
    await act(async () => void fireEvent.click(screen.getByTestId("claude-code-hint-install-copy")));
    expect(writeText).toHaveBeenCalledWith(commands.install);
  });
});

describe("G1: the prompt state has the line to paste, once", () => {
  it("prompt: one command box, right for the tab; Linux and Codex too", async () => {
    permissions(status("prompt"));
    const { c } = stub(async () => false);
    mount(c);
    await toCode();
    await settle();
    expect(screen.getAllByTestId("claude-code-hint-install")).toHaveLength(1);
    expect(screen.getByTestId("claude-code-hint-install").textContent).toBe(commands.install);
    expect(screen.getByTestId("claude-code-access-prompt").textContent).toContain("Paste the Always On line in Terminal again");
    fireEvent.click(screen.getByTestId("claude-code-tab-windows"));
    expect(screen.getByTestId("claude-code-hint-install").textContent).toBe(commands.windows.install);
    fireEvent.click(screen.getByTestId("claude-code-tab-linux"));
    expect(screen.getByTestId("claude-code-hint-install").textContent).toBe(commands.install);
    expect(screen.getByTestId("claude-code-access-prompt").textContent).toContain("Paste the Option Always On line");
  });
  it("Codex gets its own bridge line in the prompt state", async () => {
    permissions(status("prompt"));
    const { c } = stub(async () => false);
    mount(c, { engine: "codex" });
    await toCode();
    await settle();
    expect(screen.getAllByTestId("claude-code-hint-install")).toHaveLength(1);
    expect(screen.getByTestId("claude-code-hint-install").textContent).toBe(commands.install);
  });
});

describe("G3: the permission name", () => {
  const q = (map: Record<string, string>) => ({
    permissions: {
      query: async (d: { name: string }) => {
        if (!(d.name in map)) throw new TypeError("unknown");
        return { state: map[d.name] };
      },
    },
  });
  it("local-network-access denied with loopback-network granted gives granted", async () => {
    expect(accessOf(await readLocalAccess(q({ "local-network-access": "denied", "loopback-network": "granted" })))).toBe("granted");
  });
  it("a browser that knows only the older name still works", async () => {
    expect(accessOf(await readLocalAccess(q({ "local-network-access": "denied" })))).toBe("denied");
    expect(accessOf(await readLocalAccess(q({ "local-network-access": "granted" })))).toBe("granted");
  });
  it("a browser that knows only loopback-network works; one that knows neither is unknown", async () => {
    expect(accessOf(await readLocalAccess(q({ "loopback-network": "prompt" })))).toBe("prompt");
    expect(accessOf(await readLocalAccess(q({})))).toBe("unknown");
  });
  it("asks the older name only when the newer one is unknown", async () => {
    const names: string[] = [];
    await readLocalAccess({ permissions: { query: async (d: { name: string }) => (names.push(d.name), { state: "granted" }) } });
    expect(names).toEqual(["loopback-network"]);
  });
});

describe("G4: the Safari route shows a short line pointing to step 3", () => {
  it("status 0 on the relay route", async () => {
    const errors: Array<string | null> = [];
    const { c } = stub(async () => false);
    c.pair = async () => {
      throw new ClaudeCodeBridgeError(0, "The bridge is not running. Option One Session: node x.mjs");
    };
    mount(c, { relayBrowser: true }, (m) => void errors.push(m));
    await toCode();
    fireEvent.change(screen.getByLabelText("Pairing code"), { target: { value: "ABC-DEF" } });
    await act(async () => void fireEvent.submit(screen.getByLabelText("Pairing code").closest("form")!));
    expect(errors.at(-1)).toBe(BRIDGE_DOWN_LINE_RELAY);
    expect(BRIDGE_DOWN_LINE_RELAY).toBe("The bridge did not answer. Check the bridge window in step 3.");
  });
});

describe("G2: command not found", () => {
  it("Mac and Linux say what to do; Windows does not", () => {
    const { c } = stub(async () => false);
    mount(c);
    const line = "If it says command not found, do what the installer printed under Setup notes.";
    for (const sys of ["mac", "linux"]) {
      fireEvent.click(screen.getByTestId(`claude-code-tab-${sys}`));
      expect(screen.getByTestId("claude-code-command-not-found").textContent).toBe(line);
    }
    fireEvent.click(screen.getByTestId("claude-code-tab-windows"));
    expect(screen.queryByTestId("claude-code-command-not-found")).not.toBeInTheDocument();
  });
});
