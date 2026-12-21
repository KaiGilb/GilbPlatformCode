// ControlHonest batch 9: fault 27 (Copy says Copied only when it did, and goes back to Copy) and the line of fault 81 (no dash in the button).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { bridgeCommands, createClaudeCodeClient } from "@kaigilb/gilbplatformcode-claude-code-client";
import { ClaudeCodeConnect } from "./index";

const commands = bridgeCommands({ origin: "https://app.example.com", basePath: "/", allowOrigin: "https://app.example.com" });
const client = () => createClaudeCodeClient({ principal: "https://pelle.example/base", platformOrigin: "https://gilb.com", bridgeUrl: "http://127.0.0.1:47821", getAuthHeaders: async () => ({}) });
// The one-off command sits behind "Always On did not install?" on the Mac tab: open it first.
const ui = () => {
  render(<ClaudeCodeConnect relayBrowser={false} client={client()} commands={commands} onConnected={() => {}} />);
  fireEvent.click(screen.getByTestId("claude-code-rescue"));
};
/** A clipboard whose writeText the test controls (jsdom has none unless a user-event setup adds one). */
function clipboard(writeText: ((t: string) => Promise<void>) | undefined) {
  const fn = writeText ? vi.fn(writeText) : undefined;
  Object.defineProperty(navigator, "clipboard", { value: fn ? { writeText: fn } : undefined, configurable: true });
  return fn;
}
const copyButton = () => screen.getAllByRole("button", { name: /^Cop(y|ied)$/ })[0]!;

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fault 27: Copy", () => {
  it("says Copied only after the computer took the text, and goes back to Copy", async () => {
    vi.useFakeTimers();
    let done!: () => void;
    const writeText = clipboard(() => new Promise<void>((r) => (done = r)))!;
    ui();
    fireEvent.click(copyButton());
    expect(writeText).toHaveBeenCalledWith(commands.start);
    expect(copyButton().textContent).toBe("Copy");
    await act(async () => done());
    expect(copyButton().textContent).toBe("Copied");
    await act(async () => void vi.advanceTimersByTime(3000));
    expect(copyButton().textContent).toBe("Copy");
  });
  it("stays Copy when the computer refuses the text", async () => {
    clipboard(() => Promise.reject(new Error("denied")));
    ui();
    await act(async () => void fireEvent.click(copyButton()));
    expect(copyButton().textContent).toBe("Copy");
    expect(screen.getByText("Not copied. Select the text and copy it yourself.")).toBeTruthy();
    clipboard(() => Promise.resolve());
    await act(async () => void fireEvent.click(copyButton()));
    expect(screen.queryByText(/Not copied/)).toBeNull();
  });
  it("stays Copy when there is no clipboard at all", async () => {
    clipboard(undefined);
    ui();
    await act(async () => void fireEvent.click(copyButton()));
    expect(copyButton().textContent).toBe("Copy");
    expect(screen.getByText("Not copied. Select the text and copy it yourself.")).toBeTruthy();
  });
  it("each box has its own Copied", async () => {
    clipboard(() => Promise.resolve());
    ui();
    const [first, second] = screen.getAllByRole("button", { name: /^Cop(y|ied)$/ });
    await act(async () => void fireEvent.click(first!));
    expect(first!.textContent).toBe("Copied");
    expect(second?.textContent ?? "Copy").toBe("Copy");
  });
});

describe("fault 81: the button into the code step has no dash", () => {
  it("reads I've started it, enter code", () => {
    ui();
    const b = screen.getByRole("button", { name: /I've started it/ });
    expect(b.textContent).toBe("I've started it, enter code");
  });
});
