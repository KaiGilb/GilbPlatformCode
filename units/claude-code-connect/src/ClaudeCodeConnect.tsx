import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ComponentType, type ReactElement, type ReactNode } from "react";
import { ClaudeCodeBridgeError, type BridgeEngine, type ClaudeCodeClient, type ClaudeCodeReadback } from "@kaigilb/gilbplatformcode-claude-code-client";
import type { BridgeCommands } from "@kaigilb/gilbplatformcode-claude-code-client";

export interface ClaudeCodeButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "ghost";
}

/** The built-in button. An app with its own design system passes its own through `Button`. */
function DefaultButton({ variant = "primary", className, ...rest }: ClaudeCodeButtonProps): ReactElement {
  return <button {...rest} className={`gcc-btn gcc-btn--${variant}${className ? ` ${className}` : ""}`} />;
}

export type ClaudeCodeSystem = "mac" | "windows" | "linux";

/** Which tab to open on, from the browser's platform string. Windows, then Linux (not Android), else Mac. */
export function defaultSystem(platformString: string): ClaudeCodeSystem {
  if (platformString.includes("Win")) return "windows";
  if (platformString.includes("Linux") && !platformString.includes("Android")) return "linux";
  return "mac";
}

function detectSystem(): ClaudeCodeSystem {
  try {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return defaultSystem(nav.userAgentData?.platform || nav.platform || nav.userAgent || "");
  } catch {
    return "mac";
  }
}

/**
 * True only for Safari-family WebKit (Safari on Mac, Safari and every browser on iOS that reports no other name).
 * Those browsers reach the bridge only through the bridge window. This is a display hint from the user-agent
 * string, not security: the bridge and client decide what is allowed.
 */
export function isRelayBrowser(userAgent: string): boolean {
  return /AppleWebKit\//.test(userAgent) && !/(Chrome|Chromium|CriOS|Edg|EdgiOS|Firefox|FxiOS|OPR|Opera|Brave|Vivaldi|Arc)\//.test(userAgent);
}

/** Reads the user agent at render time. Default false when it cannot be read. */
export function detectRelayBrowser(): boolean {
  try {
    return isRelayBrowser(navigator.userAgent || "");
  } catch {
    return false;
  }
}

/**
 * True when the browser is Brave. Brave's user agent looks like Chrome, so this reads its documented API:
 * `navigator.brave` is an object with an `isBrave` function. Default false when it cannot be read.
 * Pass a navigator-like value to test; with none it reads the real `navigator`.
 */
export function isBraveBrowser(nav?: unknown): boolean {
  try {
    const n = (nav === undefined ? (typeof navigator === "undefined" ? undefined : navigator) : nav) as { brave?: { isBrave?: unknown } } | null | undefined;
    const b = n?.brave;
    return typeof b === "object" && b !== null && typeof b.isBrave === "function";
  } catch {
    return false;
  }
}

/**
 * Browsers that pair with Claude Code, shown on the Mac tab. Measured on a Mac, 2026-11-05, bridge 0.1.6:
 * Chrome and Edge pass. Safari works through the bridge window (real Safari 26.5 spike, 2026-11-07; a person paired
 * and chatted through it the same day). Brave works once the person sets Apps on device to Allow in Site settings
 * (a person on a Mac, 2026-11-07, bridge 0.1.7). Nothing else is measured; add a browser here only after it passes.
 */
export const SUPPORTED_BROWSERS: readonly string[] = ["Chrome", "Edge", "Safari", "Brave"];
/** Browsers measured to fail. None now. */
export const NOT_YET_BROWSERS: readonly string[] = [];

/** Mac: look up the newest LTS release on nodejs.org, download its official .pkg, run the installer (asks for the Mac password). Raw string: the shell must see \t, $10, $1 and $V as written. */
export const NODE_INSTALL_MAC = String.raw`V=$(curl -fsSL https://nodejs.org/dist/index.tab | awk -F'\t' 'NR>1 && $10!="-" && v=="" {v=$1} END {print v}') && curl -fsSL "https://nodejs.org/dist/$V/node-$V.pkg" -o /tmp/node.pkg && sudo installer -pkg /tmp/node.pkg -target /`;
/** Linux (Debian and Ubuntu): curl, then the two programs a code chat's sandbox needs. A fresh Ubuntu has no curl, and every later command on this page uses it. */
export const SANDBOX_INSTALL_LINUX = "sudo apt-get install -y curl bubblewrap socat";
/** Windows: winget installs the LTS release of Node.js. */
export const NODE_INSTALL_WINDOWS = "winget install OpenJS.NodeJS.LTS";

const BRAVE_OTHER_BROWSERS_SENTENCE = "Brave needs one setting, shown here when you open this page in Brave.";
export const BRAVE_STEPS_HEADING = "Brave: allow it once yourself. Brave does not ask.";
/** The five steps; the last one differs between the Mac supported-browsers item and step 3. */
export const BRAVE_STEPS: readonly string[] = [
  "In Brave's address bar, click the small icon with two sliders, at the far left just before this site's address.",
  "In the panel that opens, click Site settings at the bottom. It opens in a new tab.",
  "Scroll to the very bottom of that list and find Apps on device. (Not Local network, just above it: leave that one as it is.)",
  "Set Apps on device to Allow.",
];
export const BRAVE_LAST_STEP_ITEM = "Go back to this tab. You can now pair.";
export const BRAVE_LAST_STEP_CHECK = "Go back to this tab and click Check again.";

const SAFARI_WINDOW_SENTENCE = "In Safari, Claude Code uses a small bridge window (step 3). Keep it open while you chat.";
export const RELAY_STEP_TEXT = "Safari reaches the bridge only through a small window. Press the button, then keep the window open while you chat (you can minimise it).";
export const RELAY_STEP_CHECK = "If the window says it cannot connect, check the bridge is running: paste the Always On command from step 2 again.";
export const RELAY_OPEN_LINE = "The bridge window is open.";
export const RELAY_BAR_TEXT = "Safari needs the bridge window for Claude Code.";
export const RELAY_FAILED =
  "The bridge window did not open. If Safari blocked it, allow pop-ups for this site (Safari › Settings for This Website › Pop-up Windows › Allow) and try again. If it opened but stayed empty, your bridge is older: run the Always On command in step 2 again to update it.";

/** Install line for Claude Code (Mac and Linux), the same as Anthropic's setup page and our support pages. */
export const CLAUDE_INSTALL_UNIX = "curl -fsSL https://claude.ai/install.sh | bash";
/** Install line for Claude Code on Windows: Anthropic's own PowerShell line. */
export const CLAUDE_INSTALL_WINDOWS = "irm https://claude.ai/install.ps1 | iex";
/** Sign-in line for Claude Code, on every system. */
export const CLAUDE_LOGIN = "claude auth login";
/** Codex on Mac and Linux. `--prefix ~/.local` keeps the install out of root's global folder. */
export const CODEX_INSTALL_UNIX = "npm install -g --prefix ~/.local @openai/codex";
/** Codex on Mac and Linux. The new binary is not on PATH in the window that installed it. */
export const CODEX_LOGIN_UNIX = "~/.local/bin/codex login";
/** Codex on Windows. PowerShell's default policy refuses `npm.ps1`; `npm.cmd` runs. */
export const CODEX_INSTALL_WINDOWS = "npm.cmd install -g @openai/codex";
/** Codex on Windows. PowerShell's default policy refuses `codex.ps1`; `codex.cmd` runs. */
export const CODEX_LOGIN_WINDOWS = "codex.cmd login";
/** Grok on Mac and Linux, xAI's installer. */
export const GROK_INSTALL_UNIX = "curl -fsSL https://x.ai/cli/install.sh | bash";
/** Grok on Mac and Linux. The installer writes this binary, which is not on PATH in that same window. */
export const GROK_LOGIN_UNIX = "~/.grok/bin/grok login";
/** How to open Terminal on a Mac. */
export const MAC_OPEN_TERMINAL = "To open Terminal: press Command and Space, type Terminal, press Enter.";
/** What a good Always On install prints first, on every system. */
export const GOOD_INSTALL_WORDS = "Always-on bridge installed";
/** The look-again timing (point 3). The first looks are quick, then slower, then it stops and leaves the Check again button. */
export const AUTO_LOOK_DELAYS_MS: readonly number[] = [4000, 4000, 4000, 4000, 4000, 10000, 10000, 10000, 10000, 10000, 20000, 20000, 20000, 20000, 20000];
/** A look that takes longer than this may be waiting for a browser question. The window stops looking by itself then. */
export const AUTO_LOOK_SLOW_MS = 2500;
export const AUTO_LOOK_STOPPED = "The window is not looking by itself now. When the bridge is started, press Check again.";
export const BACK_TO_STEPS = "Back to steps 1 and 2";
/** The browser's own names for the permission that lets a page reach this computer. Reading one never asks the person anything. */
const LOCAL_ACCESS_PERMISSIONS = ["loopback-network", "local-network-access"] as const;

/** What the browser says about this page reaching apps on this computer. "unknown": the browser does not tell (a look there never asks). */
export type LocalAccess = "granted" | "prompt" | "denied" | "unknown";
type StatusLike = { state?: string; addEventListener?: (t: string, f: () => void) => void; removeEventListener?: (t: string, f: () => void) => void };

/** The one state of several permission objects: any denied is denied, else any prompt is prompt, else granted; none at all is unknown. Reads the live `state` each time. */
export function accessOf(statuses: readonly StatusLike[]): LocalAccess {
  if (statuses.length === 0) return "unknown";
  const states = statuses.map((x) => x.state);
  if (states.includes("denied")) return "denied";
  if (states.some((x) => x !== "granted")) return "prompt";
  return "granted";
}

/** Reads the permission objects the browser has for this page. Never asks. A name the browser does not know is left out. */
export async function readLocalAccess(nav?: unknown): Promise<StatusLike[]> {
  const out: StatusLike[] = [];
  try {
    const n = (nav === undefined ? (typeof navigator === "undefined" ? undefined : navigator) : nav) as { permissions?: { query?: (d: { name: string }) => Promise<StatusLike> } } | null | undefined;
    const q = n?.permissions?.query;
    if (typeof q !== "function") return out;
    // The first name the browser knows is the one that answers; the older name is used only where the newer one is unknown.
    for (const name of LOCAL_ACCESS_PERMISSIONS) {
      try {
        out.push(await q.call(n!.permissions, { name }));
        break;
      } catch {
        /* this browser does not know the name */
      }
    }
  } catch {
    /* none */
  }
  return out;
}

/** Whether a look by itself is safe right now: the browser has allowed the page, or does not say. Never true while a question could come up. */
export async function mayLookAgain(nav?: unknown): Promise<boolean> {
  const a = accessOf(await readLocalAccess(nav));
  return a === "granted" || a === "unknown";
}

/** The three states of the hint (F1): the browser is asking, the person refused, or looking (or pasting the line) is the right help. */
export const ACCESS_PROMPT = "Your browser may be asking whether this page can use apps on this device. Choose Allow.";
export const ACCESS_DENIED = "This site is not allowed to use apps on this device. Open the site settings (the icon left of the address), allow it, then press Check again.";
/** Shown on the pairing screen in place of the client's own red text when the bridge did not answer (F2). */
export const BRIDGE_DOWN_LINE = "The bridge did not answer. See the hint above.";
/** The same, on the Safari route, where the window of step 3 is the bridge (G4). */
export const BRIDGE_DOWN_LINE_RELAY = "The bridge did not answer. Check the bridge window in step 3.";

/** The characters a pairing code is made of (the bridge's own alphabet: no 0, 1, I, O). */
const PAIRING_CODE_ALPHABET = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
/** True when the text is a whole pairing code: 6 characters of the alphabet once spaces and dashes are dropped. */
export function isPairingCode(text: string): boolean {
  return PAIRING_CODE_ALPHABET.test(text.toUpperCase().replace(/[\s-]/g, ""));
}

/**
 * Codex and Grok share one readiness screen. The strings and test ids stay the ones each engine already shows.
 * No `engines` array is an older bridge. For Codex, an array with no usable entry is a list the page cannot read.
 * For Grok, a list with no grok entry uses the out-of-date sentence: bridge 0.10.10 lists claude and codex only.
 * The client drops a grok entry it cannot read, so the page cannot tell that from a missing one; updating mends both.
 */
const NAMED_ENGINE = {
  codex: {
    outOfDate: "Your bridge is out of date. Update it to use Codex.",
    unreadable: "Codex sent a model list this page cannot read. Update GilbApp's page (reload it), and if it stays, tell us.",
    checking: "Checking Codex on your computer…",
    failed: "Codex could not connect.",
    billing: "It is billed to your ChatGPT subscription, and your turns stay on your computer.",
    mailSubject: "Codex%20on%20Windows",
    name: "Codex",
    stateId: "codex-state",
    againId: "codex-check-again",
    pairedId: "codex-already-paired",
  },
  grok: {
    outOfDate: "Your bridge is out of date. Update it to use Grok.",
    checking: "Checking Grok on your computer…",
    failed: "Grok could not connect.",
    billing: "It is billed to your Grok subscription, and your turns stay on your computer.",
    mailSubject: "Grok%20on%20Windows",
    name: "Grok",
    stateId: "grok-state",
    againId: "grok-check-again",
    pairedId: "grok-already-paired",
  },
} as const;
type NamedEngineId = keyof typeof NAMED_ENGINE;

function namedVerdict(info: { engines?: BridgeEngine[] }, id: NamedEngineId): { ready: true } | { ready: false; text: string } {
  const spec = NAMED_ENGINE[id];
  const engines = info.engines;
  if (!engines) return { ready: false, text: spec.outOfDate };
  const entry = engines.find((e) => e.id === id);
  if (!entry) return { ready: false, text: id === "grok" ? NAMED_ENGINE.grok.outOfDate : NAMED_ENGINE.codex.unreadable };
  if (entry.ready) return { ready: true };
  if (entry.checking && !entry.reason) return { ready: false, text: spec.checking };
  return { ready: false, text: entry.reason ?? "" };
}

/** "A", "A and B", "A, B and C". */
function listWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}
/** "A", "A or B", "A, B or C". */
function orWords(words: readonly string[]): string {
  if (words.length <= 1) return words.join("");
  return `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}`;
}

function BraveSteps({ last }: { last: string }): ReactElement {
  return (
    <div className="gcc-note" data-testid="claude-code-brave-steps">
      <p className="gcc-text">
        <strong>{BRAVE_STEPS_HEADING}</strong>
      </p>
      <ol className="gcc-steps-list">
        {[...BRAVE_STEPS, last].map((t) => (
          <li key={t}>{t}</li>
        ))}
      </ol>
    </div>
  );
}

const ALLOW_BEFORE_PAIR = "When you pair, your browser may ask to use apps on this device. Choose Allow.";
const ALLOW_AFTER_BLOCK =
  "If your browser asked to let this page use apps on this device, choose Allow. If you chose Block, open the site settings (the icon left of the address) and allow it, then check again.";

export const WINDOWS_HELP_LINE = "If something does not work,";
const WINDOWS_BROWSER_SENTENCE = "Use Chrome on Windows. Edge and Brave use the same engine as Chrome but have not been tried on Windows yet.";
const WINDOWS_OPEN_POWERSHELL = "You will paste commands into PowerShell. To open it: press the Windows key, type PowerShell, and press Enter.";
const WINDOWS_ALLOW_SENTENCE = "When you pair, Chrome may ask to use apps on this device. Choose Allow.";

const SYSTEMS: { id: ClaudeCodeSystem; label: string }[] = [
  { id: "mac", label: "Mac" },
  { id: "windows", label: "Windows" },
  { id: "linux", label: "Linux" },
];

export interface ClaudeCodeConnectProps {
  client: ClaudeCodeClient;
  /** From `bridgeCommands(...)`. */
  commands: BridgeCommands;
  /** Called once, after the person typed the right code and the secret is kept for this tab. */
  onConnected: (readback: ClaudeCodeReadback) => void;
  /** Where to show errors. When omitted the component shows them itself, under the form. Called with null to clear. */
  onError?: (message: string | null) => void;
  /** Where a person writes if Windows does not work for them (the Windows early notice). The host passes it (this unit names no host); without it the Windows tab shows no mail link. */
  supportEmail?: string;
  /** Browsers shown as supported on the Mac tab. Optional; defaults to `SUPPORTED_BROWSERS`. */
  supportedBrowsers?: readonly string[];
  /** Browsers shown as not able to connect yet. Optional; defaults to `NOT_YET_BROWSERS`. When empty, the "cannot connect" sentence is left out. */
  notYetBrowsers?: readonly string[];
  /** Your own button component (same props as a `<button>` plus `variant`). Default: a plain button styled by claude-code.css. */
  Button?: ComponentType<ClaudeCodeButtonProps>;
  /** Whether this browser needs the bridge window (Safari). Optional; default is read from the user agent. For tests and hosts. */
  relayBrowser?: boolean;
  /** Overrides Brave detection (`isBraveBrowser()`), for tests and hosts. */
  braveBrowser?: boolean;
  /**
   * Which program step 1 sets up. "claude" (the default) is today's Claude Code setup.
   * "codex" sets up Codex and tells the app only once the bridge reports Codex ready.
   * "grok" sets up Grok the same way, on the person's own Grok subscription.
   * Spec: Chat.CodexConnect.PagePart.Units — engine on the connect view.
   */
  engine?: "claude" | "codex" | "grok";
}

/** Seconds the button says Copied for. */
const COPIED_FOR_MS = 2000;

/** Copy for one command. It says Copied only when the computer took the text, and goes back to Copy after a moment. When the computer refuses, a line beside the button says so. */
function CopyButton({ Button, text, testId, label }: { Button: ComponentType<ClaudeCodeButtonProps>; text: string; testId?: string; label?: string }): ReactElement {
  const [copied, setCopied] = useState<"idle" | "copied" | "refused">("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  const copy = async () => {
    if (timer.current) clearTimeout(timer.current);
    let taken = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        taken = true;
      }
    } catch {
      taken = false;
    }
    if (!alive.current) return;
    setCopied(taken ? "copied" : "refused");
    if (taken) timer.current = setTimeout(() => setCopied("idle"), COPIED_FOR_MS);
  };
  return (
    <>
      <Button type="button" variant="ghost" onClick={() => void copy()} data-testid={testId} aria-label={label}>
        {copied === "copied" ? "Copied" : "Copy"}
      </Button>
      {copied === "refused" ? (
        <span className="gcc-text" role="status">
          Not copied. Select the text and copy it yourself.
        </span>
      ) : null}
    </>
  );
}

/**
 * The Connect > Claude Code flow, in two steps, ready to drop in under your own provider chooser:
 *   1. instructions: the one-off command and the always-on command, each with Copy;
 *   2. the code box: it looks for the bridge on this computer, then trades the typed code for the secret.
 * Rendering it IS choosing Claude Code, so mount it when the person picks that provider and unmount it on Cancel.
 * Pass `engine: "codex"` for the Codex setup. Claude's screens stay as they are.
 */
export function ClaudeCodeConnect({ client, commands, onConnected, onError, supportEmail, supportedBrowsers = SUPPORTED_BROWSERS, notYetBrowsers = NOT_YET_BROWSERS, Button = DefaultButton, relayBrowser, braveBrowser, engine = "claude" }: ClaudeCodeConnectProps): ReactElement | null {
  const isRelay = relayBrowser ?? detectRelayBrowser();
  const isBrave = braveBrowser ?? isBraveBrowser();
  const [stage, setStage] = useState<"steps" | "code">("steps");
  const [bridgeUp, setBridgeUp] = useState<boolean | null>(null);
  const [pairCode, setPairCode] = useState("");
  const [pairing, setPairing] = useState(false);
  const [checking, setChecking] = useState(false);
  // True once the window has stopped looking again by itself (too many looks, or a look that was slow). Check again still works.
  const [autoStopped, setAutoStopped] = useState(false);
  const lookRunning = useRef(false);
  const [ownError, setOwnError] = useState<string | null>(null);
  const [relay, setRelay] = useState<"closed" | "opening" | "open">(() => client.relayState());
  const [relayFailed, setRelayFailed] = useState(false);
  // Mac and Windows show Option Always On alone; "Always On did not install?" opens Option One Session as the way out. Linux shows both.
  const [rescue, setRescue] = useState(false);
  const [system, setSystem] = useState<ClaudeCodeSystem>(detectSystem);
  const namedId: NamedEngineId | null = engine === "codex" || engine === "grok" ? engine : null;
  // null until that engine's hello has been read. The sentence stays up until the entry is ready.
  const [namedHold, setNamedHold] = useState<string | null>(null);
  const [namedReady, setNamedReady] = useState(false);
  const toldConnected = useRef(false);
  const savedReadback = useRef<ClaudeCodeReadback | null>(null);
  // Once, on the first render: a pair later in this visit must not switch to the already-paired layout.
  const pairedAtMount = useRef<boolean | null>(null);
  if (pairedAtMount.current === null) pairedAtMount.current = namedId !== null && client.load() !== null;
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;
  const tabRefs = useRef<Partial<Record<ClaudeCodeSystem, HTMLButtonElement | null>>>({});
  const codeId = useId();
  const uid = useId();

  const setError = useCallback(
    (msg: string | null) => {
      if (onError) onError(msg);
      else setOwnError(msg);
    },
    [onError],
  );

  // The app is told once, and only when the named engine's entry is ready. Claude never comes through here.
  // Spec: Chat.CodexConnect.PagePart.Units — onConnected only when Codex is ready. Grok uses the same gate.
  const settleNamed = useCallback((info: { engines?: BridgeEngine[] }, readback: ClaudeCodeReadback | null) => {
    if (namedId === null) return;
    const verdict = namedVerdict(info, namedId);
    if (verdict.ready) {
      if (readback && !toldConnected.current) {
        toldConnected.current = true;
        setNamedReady(true);
        onConnectedRef.current(readback);
      }
      return;
    }
    setNamedHold(verdict.text);
  }, [namedId]);

  const loadNamedInfo = useCallback(async (): Promise<{ engines?: BridgeEngine[] }> => {
    try {
      return await client.bridgeInfo();
    } catch {
      // A hello that cannot be read has no engines. The person sees the out-of-date sentence.
      return {};
    }
  }, [client]);

  // A later read (Check again, or the pair that just finished) must beat a read that left earlier.
  const namedTicket = useRef(0);
  const refreshNamed = useCallback(async (readback: ClaudeCodeReadback | null, still: () => boolean) => {
    const mine = ++namedTicket.current;
    const info = await loadNamedInfo();
    if (!still() || mine !== namedTicket.current) return;
    settleNamed(info, readback);
  }, [loadNamedInfo, settleNamed]);

  const enterCode = useCallback(async () => {
    setError(null);
    setBridgeUp(null);
    setStage("code");
    setAutoStopped(false);
    setBridgeUp(await client.probe());
  }, [client, setError]);

  // Looks for the bridge again WITHOUT clearing the typed code: the person may have the
  // code already and only started the bridge late (Kai, 2026-11-04).
  const recheck = useCallback(async () => {
    setChecking(true);
    setAutoStopped(false);
    lookRunning.current = true;
    try {
      const up = await client.probe();
      setBridgeUp(up);
      if (up) setError(null);
    } finally {
      lookRunning.current = false;
      setChecking(false);
    }
  }, [client, setError]);

  // What the browser says about this page reaching apps on this device. Followed through its own "change" event.
  const [access, setAccess] = useState<LocalAccess>("unknown");
  const accessStatuses = useRef<StatusLike[]>([]);
  useEffect(() => {
    if (stage !== "code" || isRelay) return;
    let alive = true;
    const listeners: Array<() => void> = [];
    void readLocalAccess().then((statuses) => {
      if (!alive) return;
      accessStatuses.current = statuses;
      const update = () => {
        const a = accessOf(statuses);
        setAccess(a);
        if (a === "granted") setAutoStopped(false);
      };
      for (const st of statuses) {
        st.addEventListener?.("change", update);
        listeners.push(() => st.removeEventListener?.("change", update));
      }
      update();
    });
    return () => {
      alive = false;
      for (const off of listeners) off();
      accessStatuses.current = [];
    };
  }, [stage, isRelay]);
  /** The live state, read again before every look: a look never raises the browser's question by itself. */
  const accessNow = (): LocalAccess => accessOf(accessStatuses.current);

  // Looks again by itself while the code screen says the bridge does not answer, but only while looking is safe: the browser has allowed the page
  // (or does not say). It starts when the permission becomes granted and stops when it no longer is. One look at a time, never while the page is
  // hidden, slower and slower, and it stops after a slow look (the browser may be asking) or after the last delay. Safari-family browsers are left out.
  const looking = access === "granted" || access === "unknown";
  const cameFromPrompt = useRef(false);
  useEffect(() => {
    if (access === "prompt") cameFromPrompt.current = true;
  }, [access]);
  useEffect(() => {
    if (stage !== "code" || bridgeUp !== false || isRelay || autoStopped || !looking) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let n = 0;
    const clear = () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
    };
    const schedule = (first = false) => {
      clear();
      if (!alive || (typeof document !== "undefined" && document.hidden)) return;
      const delay = first && cameFromPrompt.current ? 300 : AUTO_LOOK_DELAYS_MS[n];
      if (first) cameFromPrompt.current = false;
      if (delay === undefined) {
        setAutoStopped(true);
        return;
      }
      timer = setTimeout(() => void look(), delay);
    };
    const look = async () => {
      timer = null;
      if (!alive || (typeof document !== "undefined" && document.hidden)) return;
      const a = accessNow();
      if (a === "prompt" || a === "denied") return; // the permission was withdrawn: no look; the change event starts this effect again
      if (lookRunning.current) return schedule(); // a look is already out: never a second one
      n += 1;
      lookRunning.current = true;
      const t0 = Date.now();
      let up = false;
      try {
        up = await client.probe();
      } catch {
        up = false;
      } finally {
        lookRunning.current = false;
      }
      if (!alive) return;
      if (up) {
        setBridgeUp(true);
        setError(null);
        return;
      }
      if (Date.now() - t0 > AUTO_LOOK_SLOW_MS) {
        setAutoStopped(true);
        return;
      }
      schedule();
    };
    const onVisibility = () => {
      if (typeof document === "undefined") return;
      if (document.hidden) clear();
      else if (timer === null && !lookRunning.current) {
        n = 0;
        schedule();
      }
    };
    schedule(true);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    return () => {
      alive = false;
      clear();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [stage, bridgeUp, isRelay, autoStopped, looking, client, setError]);

  useEffect(() => {
    setRelay(client.relayState());
    return client.onRelayChange(setRelay);
  }, [client]);

  useEffect(() => {
    // Claude does not read engines. Codex and Grok read them at once only when this page opens already paired.
    // Spec: Chat.CodexConnect.PagePart.Units — codex readiness at mount.
    if (namedId === null || client.load() === null) return;
    let live = true;
    void refreshNamed(client.readConnected(), () => live);
    return () => {
      live = false;
    };
  }, [namedId, client, refreshNamed]);

  const openWindow = () => {
    // First statement, no await before it: the pop-up is only allowed inside the click.
    const opened = client.openRelay();
    setRelayFailed(false);
    void (async () => {
      if (await opened) {
        await recheck();
      } else {
        setRelayFailed(true);
      }
    })();
  };

  const pair = useCallback(async () => {
    if (pairing || !isPairingCode(pairCode)) return;
    setError(null);
    setPairing(true);
    try {
      const readback = await client.pair(pairCode.replace(/\s/g, ""));
      setPairCode("");
      setBridgeUp(true);
      // Codex and Grok stay on this screen until the bridge says that engine is ready. Claude tells the app at once, as before.
      // Spec: Chat.CodexConnect.PagePart.Units — the readiness check runs after pairing.
      if (namedId !== null) {
        savedReadback.current = readback;
        await refreshNamed(readback, () => true);
      } else {
        onConnected(readback);
      }
    } catch (err) {
      // Status 0 is "the bridge did not answer": the client's text there holds a start command of the host. The hint above has the right one.
      const down = err instanceof ClaudeCodeBridgeError && err.status === 0;
      setError(down ? (isRelay ? BRIDGE_DOWN_LINE_RELAY : BRIDGE_DOWN_LINE) : err instanceof Error ? err.message : namedId !== null ? NAMED_ENGINE[namedId].failed : "Claude Code could not connect.");
      if (err instanceof ClaudeCodeBridgeError && err.status === 0) setBridgeUp(false);
    } finally {
      setPairing(false);
    }
  }, [client, pairing, pairCode, onConnected, setError, namedId, refreshNamed, isRelay]);

  const checkNamedAgain = useCallback(async () => {
    await refreshNamed(savedReadback.current ?? client.readConnected(), () => true);
  }, [refreshNamed, client]);

  const cmdBox = ({ text, testId, copyLabel, copyTestId }: { text: string; testId?: string; copyLabel?: string; copyTestId?: string }) => (
    <div className="gcc-cmd">
      <code className="gcc-cmd__code" data-testid={testId}>
        {text}
      </code>
      <CopyButton Button={Button} text={text} testId={copyTestId} label={copyLabel} />
    </div>
  );

  const T = system === "linux" ? "terminal" : system === "windows" ? "PowerShell" : "Terminal";
  const win = system === "windows";
  const startCmd = win ? commands.windows.start : commands.start;
  const installCmd = win ? commands.windows.install : commands.install;
  // Mac and Windows show one way (Always On) until the person opens the other; Linux shows both. "Option" is said only when there are two.
  const bothOptions = system === "linux" || rescue;
  const alwaysOnName = bothOptions ? "Option Always On" : "Always On";

  const selectSystem = (id: ClaudeCodeSystem) => {
    setSystem(id);
    tabRefs.current[id]?.focus();
  };
  const onTabKey = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const i = SYSTEMS.findIndex((x) => x.id === system);
    let next: number | null = null;
    if (e.key === "ArrowRight") next = (i + 1) % SYSTEMS.length;
    else if (e.key === "ArrowLeft") next = (i + SYSTEMS.length - 1) % SYSTEMS.length;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = SYSTEMS.length - 1;
    if (next === null) return;
    e.preventDefault();
    selectSystem(SYSTEMS[next]!.id);
  };

  const section = (id: string, title: string, children: ReactNode) => (
    <div className="gcc-section" role="group" aria-labelledby={`${uid}-${id}`}>
      <h3 className="gcc-section__title" id={`${uid}-${id}`}>
        {title}
      </h3>
      {children}
    </div>
  );

  const codeEntry =
    stage === "steps" ? (
      <Button type="button" onClick={() => void enterCode()}>
        I've started it, enter code
      </Button>
    ) : (
      <div data-testid="claude-code-connect">
        {bridgeUp === false && !isRelay ? (
          <div data-testid="claude-code-bridge-hint" data-access={access}>
            {access === "prompt" ? (
              <>
                <p className="gcc-text" data-testid="claude-code-access-prompt">
                  {ACCESS_PROMPT} No question? Paste the {alwaysOnName} line in {T} again, then press Check again.
                </p>
                {cmdBox({ text: installCmd, testId: "claude-code-hint-install", copyLabel: "Copy always-on command", copyTestId: "claude-code-hint-install-copy" })}
              </>
            ) : access === "denied" ? (
              <p className="gcc-text" data-testid="claude-code-access-denied">{ACCESS_DENIED}</p>
            ) : (
              <>
                <p className="gcc-text">
                  Not reachable on this computer yet. Paste the {alwaysOnName} line in {T} again, then check again.{" "}
                  {access === "unknown" && !isBrave ? <span data-testid="claude-code-allow-hint">{ALLOW_AFTER_BLOCK}</span> : null}
                </p>
                {cmdBox({ text: installCmd, testId: "claude-code-hint-install", copyLabel: "Copy always-on command", copyTestId: "claude-code-hint-install-copy" })}
                {bothOptions ? <p className="gcc-text" data-testid="claude-code-hint-one-session">If you use Option One Session, keep its {T} window open.</p> : null}
                <p className="gcc-text" data-testid="claude-code-auto-state">{autoStopped ? AUTO_LOOK_STOPPED : "This window looks again by itself."}</p>
              </>
            )}
          </div>
        ) : null}
        {bridgeUp === false && !isRelay && isBrave && access !== "prompt" ? <BraveSteps last={BRAVE_LAST_STEP_CHECK} /> : null}
        {/* The field and Pair are always there, whatever the bridge check said: a check can run
            before the bridge is up, and hiding the field then left the person stuck (Kai, 2026-11-04).
            If the bridge really is down, Pair fails with status 0 and the hint comes back. */}
        <form
          className="gcc-form"
          onSubmit={(e) => {
            e.preventDefault();
            void pair();
          }}
        >
          <label className="gcc-sr-only" htmlFor={codeId}>
            Pairing code
          </label>
          <input
            id={codeId}
            className="gcc-input gcc-input--code"
            value={pairCode}
            onChange={(e) => setPairCode(e.target.value.toUpperCase())}
            placeholder="ABC-DEF"
            maxLength={9}
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="one-time-code"
            spellCheck={false}
            disabled={pairing}
          />
          <Button type="submit" disabled={pairing || !isPairingCode(pairCode)}>
            Pair
          </Button>
          {bridgeUp === false ? (
            <Button type="button" variant="ghost" onClick={() => void recheck()} disabled={checking} data-testid="claude-code-recheck">
              Check again
            </Button>
          ) : null}
        </form>
        <p className="gcc-text">
          <Button type="button" variant="ghost" onClick={() => setStage("steps")} data-testid="claude-code-back-to-steps">
            {BACK_TO_STEPS}
          </Button>
        </p>
      </div>
    );

  const windowStep = section(
    "window",
    "3 · Open the bridge window",
    <div data-testid="claude-code-relay">
      {relay === "open" ? (
        <p className="gcc-text" data-testid="claude-code-relay-is-open">
          {RELAY_OPEN_LINE}
        </p>
      ) : (
        <>
          <p className="gcc-text">{RELAY_STEP_TEXT}</p>
          <p className="gcc-text">{RELAY_STEP_CHECK}</p>
          <Button type="button" onClick={openWindow} disabled={relay === "opening"} data-testid="claude-code-relay-open">
            {relay === "opening" ? "Opening…" : "Open bridge window"}
          </Button>
          {relayFailed ? (
            <p className="gcc-error" role="alert" data-testid="claude-code-relay-failed">
              {RELAY_FAILED}
            </p>
          ) : null}
        </>
      )}
    </div>,
  );
  const codeTitle = `${isRelay ? 4 : 3} · Enter your pairing code`;

  const sectionThree = section(
    "code",
    codeTitle,
    <>
      {stage === "code" ? (
        <>
          <p className="gcc-text">{bothOptions ? "Option Always On: get your code by pasting this in" : "Get your code by pasting this in"} {T}.</p>
          {cmdBox({ text: win ? commands.windows.code : commands.code, testId: "claude-code-code-command", copyLabel: "Copy code command" })}
          <p className="gcc-note" data-testid="claude-code-node-note">
            {win ? "Type it exactly, starting with node." : system === "linux" ? "Type it exactly, starting with node." : 'Type it exactly, starting with node. Without node your Mac answers "Permission denied".'}
          </p>
          {bothOptions ? <p className="gcc-text">Option One Session: the code is shown in the {T} window.</p> : null}
        </>
      ) : null}
      {codeEntry}
    </>,
  );

  const sectionOne = section(
    "before",
    "1 · Before you start",
    <>
      {win ? (
        <>
          <p className="gcc-text" data-testid="claude-code-windows-browser">{WINDOWS_BROWSER_SENTENCE}</p>
          <p className="gcc-text" data-testid="claude-code-windows-open">{WINDOWS_OPEN_POWERSHELL}</p>
        </>
      ) : null}
      {system === "mac" ? <p className="gcc-text" data-testid="claude-code-mac-open">{MAC_OPEN_TERMINAL}</p> : null}
      {system === "linux" ? (
        <>
          <p className="gcc-text" data-testid="claude-code-linux-sandbox">
            First install three small programs. Option Always On does not install without them. On Debian and Ubuntu, paste this in {T}; it asks for your password:
          </p>
          {cmdBox({ text: SANDBOX_INSTALL_LINUX, testId: "claude-code-linux-sandbox-command", copyTestId: "claude-code-linux-sandbox-copy", copyLabel: "Copy sandbox programs command" })}
          <p className="gcc-text">Other systems install the same programs their own way. Option One Session starts without them: chat works, but code chats stop.</p>
        </>
      ) : null}
      <p className="gcc-text">{system === "mac" ? "You need a supported browser and two programs on your computer:" : "You need two programs on your computer:"}</p>
      <ul className="gcc-list">
        {system === "mac" ? (
          <li data-testid="claude-code-supported-browsers">
            <p className="gcc-text">
              <strong>Supported browsers: {listWords(supportedBrowsers)}.</strong>
              {notYetBrowsers.length > 0
                ? ` ${listWords(notYetBrowsers)} cannot connect to ${namedId !== null ? NAMED_ENGINE[namedId].name : "Claude Code"} yet. If you are in ${notYetBrowsers.length === 1 ? "it" : "one of them"}, open this page in ${orWords(supportedBrowsers)}.`
                : ""}{" "}
              {namedId !== null ? SAFARI_WINDOW_SENTENCE.replace("Claude Code", NAMED_ENGINE[namedId].name) : SAFARI_WINDOW_SENTENCE}{" "}{supportedBrowsers.includes("Brave") && !isBrave ? `${BRAVE_OTHER_BROWSERS_SENTENCE} ` : ""}{supportedBrowsers.includes("Brave") && isBrave ? "" : ALLOW_BEFORE_PAIR}
            </p>
            {supportedBrowsers.includes("Brave") && isBrave ? <BraveSteps last={BRAVE_LAST_STEP_ITEM} /> : null}
          </li>
        ) : null}
        {/* Node comes first for Codex (npm needs it) and for Grok (the bridge is Node). Claude keeps its own order. */}
        {/* Spec: Chat.CodexConnect.PagePart.Units — Node.js before Codex. */}
        {namedId !== null ? (
          <li>
            <p className="gcc-text">
              <strong>Node.js 18 or newer</strong>, the free program that runs the bridge. To check, type this in {T}; it should show v18 or higher:
            </p>
            {cmdBox({ text: "node --version", testId: "claude-code-node-check", copyLabel: "Copy node check command" })}
            {system === "linux" ? (
              <p className="gcc-text">
                Get it from{" "}
                <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer">
                  nodejs.org
                </a>{" "}
                if it is missing.
              </p>
            ) : (
              <>
                <p className="gcc-text">
                  {win ? `If it is missing, paste this in ${T}:` : `If it is missing, paste this in ${T}. It downloads the official installer from nodejs.org and asks for your Mac password:`}
                </p>
                {cmdBox({
                  text: win ? NODE_INSTALL_WINDOWS : NODE_INSTALL_MAC,
                  testId: "claude-code-node-install",
                  copyLabel: "Copy Node install command",
                })}
                <p className="gcc-text">
                  Then close and reopen {T} and check again with node --version. Or get it from{" "}
                  <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer">
                    nodejs.org
                  </a>
                  {win ? " (choose the LTS Windows installer)." : "."}
                </p>
              </>
            )}
          </li>
        ) : (
          <li>
            <p className="gcc-text">
              <strong>{win ? "Claude Code for Windows" : "Claude Code"}</strong>, signed in with your Claude subscription. If it is missing, paste this in {T}:
            </p>
            {cmdBox({ text: win ? CLAUDE_INSTALL_WINDOWS : CLAUDE_INSTALL_UNIX, testId: "claude-code-install-claude", copyLabel: "Copy Claude Code install command" })}
            <p className="gcc-text">When it finishes, open a new {T} window and sign in:</p>
            {cmdBox({ text: CLAUDE_LOGIN, copyLabel: "Copy sign-in command" })}
            {win ? (
              <p className="gcc-text">
                <a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noopener noreferrer">
                  Or see Anthropic's setup page
                </a>
                .
              </p>
            ) : (
              <p className="gcc-text" data-testid="claude-code-command-not-found">If it says command not found, do what the installer printed under Setup notes.</p>
            )}
          </li>
        )}
        {engine === "codex" ? (
          <li>
            <p className="gcc-text">
              <strong>Codex</strong> signed in with your ChatGPT subscription. If it is missing, paste this in {T}:
            </p>
            {cmdBox({ text: win ? CODEX_INSTALL_WINDOWS : CODEX_INSTALL_UNIX, testId: "codex-install", copyLabel: "Copy install command" })}
            <p className="gcc-text">Then sign in:</p>
            {cmdBox({ text: win ? CODEX_LOGIN_WINDOWS : CODEX_LOGIN_UNIX, testId: "codex-login", copyLabel: "Copy sign-in command" })}
            {win ? null : <p className="gcc-text">Already had Codex? Sign in with codex login.</p>}
            <p className="gcc-text" data-testid="codex-signin-note">
              Choose Sign in with ChatGPT. This app runs Codex only on your ChatGPT sign-in, never on an API key.
            </p>
          </li>
        ) : engine === "grok" ? (
          win ? (
            <li>
              <p className="gcc-text" data-testid="grok-windows">Grok is not available in this chat on Windows yet.</p>
            </li>
          ) : (
            <li>
              <p className="gcc-text">
                <strong>Grok</strong> signed in with your Grok subscription. If it is missing, paste this in {T}:
              </p>
              {cmdBox({ text: GROK_INSTALL_UNIX, testId: "grok-install", copyLabel: "Copy install command" })}
              <p className="gcc-text">Then sign in:</p>
              {cmdBox({ text: GROK_LOGIN_UNIX, testId: "grok-login", copyLabel: "Copy sign-in command" })}
              <p className="gcc-text" data-testid="grok-signin-note">
                Sign in with your Grok account. This app runs Grok only on your own Grok subscription, never on an API key.
              </p>
              <p className="gcc-text" data-testid="grok-version">This chat uses the model Grok 4.7 or newer.</p>
            </li>
          )
        ) : (
          <li>
          <p className="gcc-text">
            <strong>Node.js 18 or newer</strong>, the free program that runs the bridge. To check, type this in {T}; it should show v18 or higher:
          </p>
          {cmdBox({ text: "node --version", testId: "claude-code-node-check", copyLabel: "Copy node check command" })}
          {system === "linux" ? (
            <p className="gcc-text">
              Get it from{" "}
              <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer">
                nodejs.org
              </a>{" "}
              if it is missing.
            </p>
          ) : (
            <>
              <p className="gcc-text">
                {win ? `If it is missing, paste this in ${T}:` : `If it is missing, paste this in ${T}. It downloads the official installer from nodejs.org and asks for your Mac password:`}
              </p>
              {cmdBox({
                text: win ? NODE_INSTALL_WINDOWS : NODE_INSTALL_MAC,
                testId: "claude-code-node-install",
                copyLabel: "Copy Node install command",
              })}
              <p className="gcc-text">
                Then close and reopen {T} and check again with node --version. Or get it from{" "}
                <a href="https://nodejs.org" target="_blank" rel="noopener noreferrer">
                  nodejs.org
                </a>
                {win ? " (choose the LTS Windows installer)." : "."}
              </p>
            </>
          )}
        </li>
        )}
      </ul>
      <p className="gcc-text">{namedId !== null ? NAMED_ENGINE[namedId].billing : "It is billed to your Claude subscription, and your turns stay on your computer."}</p>
      {win ? <p className="gcc-text" data-testid="claude-code-windows-allow">{WINDOWS_ALLOW_SENTENCE}</p> : null}
    </>,
  );

  const oneSession = (
    <div className="gcc-choice">
      <p className="gcc-choice__title">Option One Session</p>
      <p className="gcc-text">Paste this in {T} and keep that window open. It shows your pairing code.</p>
      {cmdBox({ text: startCmd, testId: "claude-code-command" })}
    </div>
  );

  const sectionTwo = section(
    "start",
    "2 · Start the bridge on your computer",
    <>
      {system === "linux" ? <p className="gcc-text">Choose one option.</p> : null}
      {rescue && system !== "linux" ? (
        <p className="gcc-text" data-testid="claude-code-rescue-note">
          Read the message in {T} first: it says what is wrong.
        </p>
      ) : null}
      <div className="gcc-choices">
        <div className="gcc-choice">
          <p className="gcc-choice__title">{alwaysOnName}</p>
          <p className="gcc-text">Paste this once in {T}. It starts by itself each time you log in.</p>
          {cmdBox({
            text: win ? commands.windows.install : commands.install,
            testId: "claude-code-install-command",
            copyTestId: "claude-code-install-copy",
            copyLabel: "Copy always-on command",
          })}
          <p className="gcc-text" data-testid="claude-code-good-install">When it works, {T} first says: {GOOD_INSTALL_WORDS}.</p>
        </div>
        {bothOptions ? oneSession : null}
      </div>
      {!bothOptions ? (
        <p className="gcc-text">
          <Button type="button" variant="ghost" onClick={() => setRescue(true)} data-testid="claude-code-rescue">
            Always On did not install?
          </Button>
        </p>
      ) : null}
    </>,
  );

  const windowsHelp = (
    <div className="gcc-note" data-testid="claude-code-windows-early">
      <p className="gcc-text">
        {WINDOWS_HELP_LINE}
        {supportEmail ? (
          <>
            {" write to "}
            <a href={`mailto:${supportEmail}?subject=${namedId !== null ? NAMED_ENGINE[namedId].mailSubject : "Claude%20Code%20on%20Windows"}`} data-testid="claude-code-windows-request">
              {supportEmail}
            </a>
          </>
        ) : (
          " ask us"
        )}
        {" and we will help."}
      </p>
    </div>
  );

  const named = namedId === null ? null : NAMED_ENGINE[namedId];
  const namedGate =
    named !== null && !namedReady && (namedHold !== null || pairedAtMount.current) ? (
      <>
        {namedHold ? (
          <p className="gcc-text" data-testid={named.stateId}>
            {namedHold}
          </p>
        ) : null}
        <Button type="button" variant="ghost" onClick={() => void checkNamedAgain()} data-testid={named.againId}>
          Check again
        </Button>
      </>
    ) : null;

  // Already paired when the page opened: steps 2 and 3 would start a second bridge. Step 1 is what is left.
  // Spec: Chat.CodexConnect.PagePart.Units — already paired at mount.
  const panelBody =
    named !== null && pairedAtMount.current && !namedReady ? (
      <>
        {win ? windowsHelp : null}
        {sectionOne}
        <p className="gcc-text" data-testid={named.pairedId}>
          Your bridge is already paired. Finish step 1, then press Check again.
        </p>
        {namedGate}
      </>
    ) : stage === "code" && named !== null && namedHold !== null ? (
      <>
        {win ? windowsHelp : null}
        {namedGate}
      </>
    ) : stage === "code" ? (
      <>
        {win ? windowsHelp : null}
        {isRelay ? windowStep : null}
        {sectionThree}
      </>
    ) : (
      <>
        {win ? windowsHelp : null}
        {sectionOne}
        {sectionTwo}
        {isRelay ? windowStep : null}
        {sectionThree}
      </>
    );

  // A ready Codex or Grok entry has nothing left to show. The app was already told.
  // Spec: Chat.CodexConnect.PagePart.Units — show nothing more once Codex is ready.
  if (named !== null && namedReady) return null;

  return (
    <div className="gcc-connect">
      <div className="gcc-steps" data-testid={stage === "steps" ? "claude-code-steps" : undefined}>
        <div className="gcc-tabs" role="tablist" aria-label="Your computer">
          {SYSTEMS.map(({ id, label }) => (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              type="button"
              role="tab"
              id={`${uid}-tab-${id}`}
              aria-selected={system === id}
              aria-controls={`${uid}-panel-${id}`}
              tabIndex={system === id ? 0 : -1}
              className="gcc-tab"
              data-testid={`claude-code-tab-${id}`}
              onClick={() => setSystem(id)}
              onKeyDown={onTabKey}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="gcc-steps gcc-panel" role="tabpanel" id={`${uid}-panel-${system}`} aria-labelledby={`${uid}-tab-${system}`}>
          {panelBody}
        </div>
      </div>
      {!onError && ownError ? (
        <p className="gcc-error" role="alert" data-testid="claude-code-error">
          {ownError}
        </p>
      ) : null}
    </div>
  );
}
