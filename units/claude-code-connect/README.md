Needs: claude-code-client

# claude-code-connect

The Connect-Claude-Code view for an app: a button that walks the person through starting the local bridge, typing the short code, and pairing, plus a small badge that shows "connected" with Disconnect.

## What this is

React components and one stylesheet. View only: it shows the steps and calls a client the host built; it writes nothing itself.

- `ClaudeCodeConnect` takes `client`, `commands`, `onConnected`, and optionally `onError` and `Button`. It opens on the instruction step with the commands to paste in Terminal and a Copy button for each, checks for a bridge on the person's computer, asks for the code, and calls `onConnected(readback)` once after the right code is typed and the secret is kept. The code field and Pair are always shown, whatever the bridge check said; when the check finds no bridge it also shows the start command and a Check again button that looks again without clearing what was typed.
- Engines (0.2.0): `engine` is `"claude"` (the default; the screens stay as they are) or `"codex"` (see "Engines (0.2.0)"). Codex needs client 0.4.0. `engine` may also be `"grok"` (0.2.8; see "Engines (0.2.7)"). Grok needs client 0.6.7. The install and sign-in lines for each (0.2.9) are the ones that work in the same window: see the engine sections.
- Copy and the first button (0.2.3): each Copy button says "Copied" only when the computer took the text, and goes back to "Copy" after two seconds; when the computer refuses the text, or has no clipboard, it stays "Copy" and a line beside it says "Not copied. Select the text and copy it yourself." The button into the code step reads "I've started it, enter code" (it had a dash).
- On the Mac tab, section 1 starts with the supported browsers (`SUPPORTED_BROWSERS`: Chrome, Edge, Safari, Brave) and, if any, the ones that cannot connect yet (`NOT_YET_BROWSERS`: none now; an empty list drops the "cannot connect" sentence). Chrome and Edge pass directly (measured on a Mac, 2026-11-05); Safari works through the bridge window (below); Brave never asks the person, so in Brave the item shows a block of five numbered steps (`claude-code-brave-steps`, an ordered list under the heading "Brave: allow it once yourself. Brave does not ask.") ending "Go back to this tab. You can now pair."; in other browsers the item only adds "Brave needs one setting, shown here when you open this page in Brave." Linux and Windows show no supported-browsers item (Windows has its own browser sentence, below). In browsers other than Brave the Mac item also says the browser may ask to let the page use apps on this device, and to choose Allow (Brave sees only its steps block, which has its own `gcc-steps-list` class so the numbers show); the not-reachable hint in step 3 (Mac and Linux) repeats it and says what to do after Block.
- Windows tab (0.1.10): replaces "Windows is not available yet". It opens with one line on where to get help (`claude-code-windows-early`), as ordinary text: "If something does not work, write to <supportEmail> and we will help." (a mailto link, `claude-code-windows-request`, when the host passes `supportEmail`; without it "ask us"; the unit names no host). Then sections 1 to 3 like the Mac tab, with the PowerShell commands from `commands.windows` (needs client 0.1.6): section 1 says to use Chrome (Edge and Brave are untried on Windows), how to open PowerShell, installing Claude Code for Windows with `irm https://claude.ai/install.ps1 | iex` (`CLAUDE_INSTALL_WINDOWS`) and `claude auth login`, with a link "Or see Anthropic's setup page", Node.js 18 with the LTS Windows installer, and the Allow sentence; section 2 has Always On (`commands.windows.install`) and One Session (`commands.windows.start`); section 3 has `commands.windows.code`. "Terminal" reads "PowerShell" everywhere on this tab, including the not-reachable hint, which shows the Windows start command. Measured: unit tests and a real Chromium render (`scripts/check-windows-tab-browser.mjs`); the commands run on Windows in CI. People have it working on Windows (Kai, 2026-12-21).
- Node install command (0.1.13): the Node.js step in section 1 now has a copyable install command (`claude-code-node-install`). Mac: official installer from nodejs.org; Windows: winget.
- Brave (0.1.9): `isBraveBrowser(nav?)` is true when `navigator.brave` is an object with an `isBrave` function (Brave's documented API; its user agent looks like Chrome). It never throws and defaults to false. `ClaudeCodeConnect` reads it at render; the optional `braveBrowser` prop overrides it. In step 3, when the check fails in a non-relay Brave, the same block shows (last step "Go back to this tab and click Check again.") and the generic Allow sentence (`claude-code-allow-hint`) is absent; other non-relay browsers keep the generic sentence.
- Measured by a person on a Mac, 2026-11-07, live gilb.com/app, bridge 0.1.7: Brave never asked and the page stayed "Not reachable". In Brave, Site settings for https://gilb.com lists "Local network" and "Apps on device", both "Ask (default)". Setting "Apps on device" to Allow, then Check again, made the bridge reachable; pairing and a chat turn then worked. (The bridge is at 127.0.0.1, on this device, not the local network.) Chrome's site settings also name it "Apps on device", so the generic sentences now say "apps on this device".
- Brave screenshots (Kai, Brave on a Mac, 2026-11-07): the site-info icon is the one with two sliders, left of the address; "Site settings" sits at the bottom of that panel and opens brave://settings/content/siteDetails in a new tab; "Apps on device" is the last permission in the list, directly under "Local network". After it is set to Allow, the quick panel also shows an "Apps on device" switch; it was not checked whether that switch shows before the first Allow, so the steps do not tell people to use it.
- Measured by a person on a Mac, 2026-11-07, live gilb.com/app: in Safari, pair and chat through the bridge window PASS. Stop was not walked by a person (the reply finished instantly).
- Safari only (see `isRelayBrowser`; 0.1.15): the steps are 1, 2, "3 · Open the bridge window" and "4 · Enter your pairing code", on both screens. Step 3 (`claude-code-relay`) says Safari reaches the bridge only through a small window, with a filled Open bridge window button (`claude-code-relay-open`); while it opens the button reads Opening… and is disabled; once the window is open the button gives way to "The bridge window is open."; if it fails `RELAY_FAILED` shows under it. The click calls `client.openRelay()` as its first statement and then checks the bridge again. Other browsers keep steps 1 to 3.
- Pairing code (0.1.15): the code command, its "Type it exactly" note and the One Session line show only on the code screen, not on the first screen. The field is made for a 6-character code (`ABC-DEF`): about 11ch wide, centred, upper-cased as typed, `maxLength` 9, label "Pairing code". Pair is on only when, after dropping spaces and dashes, the code is 6 characters of `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`. The client gets the text with spaces removed (the bridge reads the code case- and dash-blind).
- `ClaudeCodeRelayButton` takes `client`, and optionally `Button`, `onOpened()`, `onFailed(message)`, `relayBrowser` and `engineName` (default `"Claude Code"`). For the chat header, after pairing. In any browser that is not Safari-family WebKit it renders nothing and never calls `client.directBlocked()` (a stopped bridge looks the same as a blocked one, so only Safari may use it). It renders nothing while `client.relayState()` is `"open"`, and nothing unless `client.directBlocked()` (checked once on mount) is true. Then it shows "Safari needs the bridge window for Claude Code." with an Open bridge window button (`claude-code-relay-bar`, `claude-code-relay-bar-open`). When the person closes the window it checks `directBlocked()` again and comes back if needed. Without `onFailed` the failure text shows inline.
- `isRelayBrowser(userAgent)` is true only for Safari-family WebKit (AppleWebKit without Chrome, Chromium, CriOS, Edg, EdgiOS, Firefox, FxiOS, OPR, Opera, Brave, Vivaldi or Arc). It is a display hint, not security. `ClaudeCodeConnect` and `ClaudeCodeRelayButton` read `navigator.userAgent` at render; the optional `relayBrowser` prop overrides it (tests, hosts).
- Measured: the relay in the person's real Safari 26.5 with a spike (2026-11-07), and the real client and bridge relay in Playwright WebKit (pair, a full turn, Stop). A person then paired and chatted through the real relay (2026-11-07, see above).
- `ClaudeCodeBadge` takes `onDisconnect`, and optionally `label` and `disconnectTestId`. It shows the provider name and a Disconnect button.
- `claude-code.css` styles both through `--gcc-*` variables with plain fallbacks.
- Exports: `ClaudeCodeConnect`, `SUPPORTED_BROWSERS`, `NOT_YET_BROWSERS`, `ClaudeCodeConnectProps`, `ClaudeCodeButtonProps`, `ClaudeCodeBadge`, `ClaudeCodeBadgeProps`, `ClaudeCodeRelayButton`, `ClaudeCodeRelayButtonProps`, `isRelayBrowser`.

It needs the `claude-code-client` unit (0.1.6 or newer, for `commands.windows`) as a peer: it uses that unit's `ClaudeCodeClient` type, `BridgeCommands` type and `ClaudeCodeBridgeError` class, and the client it is handed must come from the same copy.

## Engines (0.2.0)

`engine` chooses the program step 1 sets up. Leave it out, or pass `"claude"`, and the component renders the Claude Code setup. Pass `"codex"` and step 1 changes only as follows. Steps 2 and 3, the tabs, the browser lines, the Node.js block and the buttons stay. Node.js comes before Codex, because the install command is npm.

This version accepts client 0.6 (peer range `^0.6.0`) as well as the older lines.

The Codex item, on every tab (`{T}` is Terminal, PowerShell or terminal, as on the Claude setup):

- "**Codex** signed in with your ChatGPT subscription. If it is missing, paste this in {T}:" (0.2.9)
- on Mac and Linux, `npm install -g --prefix ~/.local @openai/codex` (`CODEX_INSTALL_UNIX`, `codex-install`, copy label "Copy install command"), then `~/.local/bin/codex login` (`CODEX_LOGIN_UNIX`, `codex-login`). One line after the sign-in: "Already had Codex? Sign in with codex login."
- on Windows, `npm.cmd install -g @openai/codex` (`CODEX_INSTALL_WINDOWS`) and `codex.cmd login` (`CODEX_LOGIN_WINDOWS`). PowerShell's default policy refuses `npm.ps1` and `codex.ps1`. No "Already had" line.
- "Then sign in:"
- "Choose Sign in with ChatGPT. This app runs Codex only on your ChatGPT sign-in, never on an API key." (`codex-signin-note`)

The billing line is "It is billed to your ChatGPT subscription, and your turns stay on your computer." The Windows mail subject is "Codex on Windows". The Windows tab has no Anthropic setup link. Every other visible "Claude Code" in that rendering says "Codex": the "cannot connect to … yet" sentence, the Safari bridge-window sentence, the relay bar (pass `engineName="Codex"` on `ClaudeCodeRelayButton`) and the fallback "Codex could not connect."

After pairing, and at once when the page opens with `engine="codex"` and `client.load()` already set, the component reads `client.bridgeInfo()` and the codex entry of `engines`:

- Ready: `onConnected(readback)` once, then the component shows nothing more. A client that was already paired uses `client.readConnected()` as the readback.
- No `engines` array (an older bridge): "Your bridge is out of date. Update it to use Codex." (`codex-state`) and a Check again button (`codex-check-again`). `onConnected` is not called.
- Not ready: the entry's `reason`, as sent (`codex-state`). When `checking` is set and there is no reason: "Checking Codex on your computer…". Check again reads `bridgeInfo()` again. `onConnected` waits until ready.
- Already paired at mount, until Codex is ready: steps 2 and 3 are replaced by "Your bridge is already paired. Finish step 1, then press Check again." (`codex-already-paired`).

With `engine` `"claude"`, none of this runs.

## Engines (0.2.7)

`engine="grok"` follows the Codex screens, for the person's own Grok subscription. Node.js stays first, because the bridge needs it. The Grok item, on Mac and Linux (`{T}` is Terminal or terminal):

- "**Grok** signed in with your Grok subscription. If it is missing, paste this in {T}:" (0.2.9)
- a command `curl -fsSL https://x.ai/cli/install.sh | bash` (`GROK_INSTALL_UNIX`, `grok-install`, copy label "Copy install command")
- "Then sign in:"
- a command `~/.grok/bin/grok login` (`GROK_LOGIN_UNIX`, `grok-login`, copy label "Copy sign-in command"). The installer writes that binary, which is not on PATH in the same window.
- "Sign in with your Grok account. This app runs Grok only on your own Grok subscription, never on an API key." (`grok-signin-note`)
- "This chat uses the model Grok 4.7 or newer." (`grok-version`; 0.2.9)

On Windows that item is only "Grok is not available in this chat on Windows yet." (`grok-windows`). The Node.js step stays.

The billing line is "It is billed to your Grok subscription, and your turns stay on your computer." The Windows mail subject is "Grok on Windows". The "cannot connect" sentence, the Safari bridge-window sentence and the fallback "Grok could not connect." name Grok. Pass `engineName="Grok"` on `ClaudeCodeRelayButton`.

Readiness follows Codex, with Grok's words. No `engines` array, and a list with no Grok entry (bridge 0.10.10 lists claude and codex only), are both "Your bridge is out of date. Update it to use Grok." Codex keeps its own sentence when its entry is missing. `checking` with no reason is "Checking Grok on your computer…"; otherwise the entry's `reason`. `onConnected` waits until the entry is ready.

## What this is not

- Not the client. Pairing, the secret, probing and chat turns are the `claude-code-client` unit.
- Not the bridge. The local process is the `claude-code-bridge` unit.
- Not a sign-in or a chat screen. It only connects.
- Not a store. It keeps nothing; the client keeps the pairing secret.

## How to take it

Package: `@kaigilb/gilbplatformcode-claude-code-connect`

Take it as a packed copy, together with the client unit it needs as a peer. From a clone of this repository at a commit, pack both and keep the packed files in the app's repository.

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <app>/vendor/gilbplatformcode-claude-code-client <app>/vendor/gilbplatformcode-claude-code-connect
(cd units/claude-code-client && npm pack --pack-destination <app>/vendor/gilbplatformcode-claude-code-client)
(cd units/claude-code-connect && npm pack --pack-destination <app>/vendor/gilbplatformcode-claude-code-connect)
echo <commit> > <app>/vendor/gilbplatformcode-claude-code-connect/SOURCE
cd <app> && npm install ./vendor/gilbplatformcode-claude-code-client/kaigilb-gilbplatformcode-claude-code-client-0.1.0.tgz ./vendor/gilbplatformcode-claude-code-connect/kaigilb-gilbplatformcode-claude-code-connect-0.1.0.tgz
```

The client is a peer dependency, not a dependency, on purpose: `instanceof ClaudeCodeBridgeError` only works when the app and this unit share one copy. Install both in the same command. The package ships TypeScript source and the stylesheet (`src/`); the host's bundler compiles it. React 19 is a peer.

## Running the tests

`npm test` first runs `scripts/refresh-client-copy.mjs` (the `pretest` step), which updates the installed copy of the client unit that the tests import. `npm run refresh:client` does the same step alone; if it says the copy is missing, run `npm ci` here first.

## Examples

```tsx
import { createClaudeCodeClient, bridgeCommands } from "@kaigilb/gilbplatformcode-claude-code-client";
import { ClaudeCodeConnect, ClaudeCodeBadge } from "@kaigilb/gilbplatformcode-claude-code-connect";
import "@kaigilb/gilbplatformcode-claude-code-connect/claude-code.css";

// appId: the app's own short id. It gives the app its own bridge file, port, state folder and label, beside GilbApp's (client README, "One bridge per app").
const commands = bridgeCommands({ origin: location.origin, basePath: "/", allowOrigin: location.origin, appId: "myapp" });
const client = createClaudeCodeClient({ principal, platformOrigin, bridgeUrl: `http://127.0.0.1:${commands.identity.port}`, getAuthHeaders });

<ClaudeCodeConnect client={client} commands={commands} onConnected={(r) => setConnected(r.connected)} />;
<ClaudeCodeBadge onDisconnect={() => client.disconnect()} />;
```

## What the host must supply

- `client`: a client from the `claude-code-client` unit, created with the host's own auth (`getAuthHeaders`), `platformOrigin`, `principal` and `bridgeUrl`.
- `commands`: the result of `bridgeCommands(...)` from the same unit.
- `onConnected`: what the app does once paired.
- Optionally `supportedBrowsers` and `notYetBrowsers` (lists of browser names; default to the exported constants; an empty `notYetBrowsers` drops the "cannot connect" sentence), `onError` (to show errors elsewhere) and `Button` (the app's own button, same props as a `<button>` plus `variant: "primary" | "ghost"`).
- The CSS variables, if the defaults do not suit (each has a fallback): `--gcc-accent`, `--gcc-accent-ink`, `--gcc-error`, `--gcc-focus`, `--gcc-ink`, `--gcc-ink-faint`, `--gcc-ink-soft`, `--gcc-line`, `--gcc-radius`, `--gcc-surface`. Import `claude-code.css` once.
- React 19, and the `claude-code-client` unit installed beside this one.

## Do not

- Do not list the client under this unit's `dependencies` or give the app a second copy of the client: the error class would no longer match.
- Do not name a vault host, store, person or key in the unit's source; the host passes them in.
- Do not fix or restyle in the unit as a side effect of taking it; a fix is its own change.

## Wrong readings

- "It pairs by itself." The client pairs; this only asks for the code and calls it.
- "It is the bridge's UI." It runs in the app's page, not on the person's computer.
- "Installing it alone works." Without the client unit installed the package manager warns of a missing peer and the import fails.

## Where it came from

`KaiGilb/gilb-claude-code` at commit 3b032c0c (v0.2.0): `src/react/ClaudeCodeConnect.tsx`, `src/react/ClaudeCodeBadge.tsx`, `src/claude-code.css`, `src/react/ClaudeCodeConnect.test.tsx` and `test-setup.ts`. Only the import paths changed (the client now comes from its package); one test line passes `bridgeUrl`, which the client unit now requires of the host.
- Linux tab (unreleased): it has Option Always On and Option One Session like the Mac (the same `commands.install` and `commands.code` lines run in a Linux shell). Above the list of programs, section 1 shows `sudo apt-get install -y curl bubblewrap socat` (`SANDBOX_INSTALL_LINUX`, `claude-code-linux-sandbox-command`, its own Copy). A fresh Ubuntu has no curl, and every later command uses it. Option Always On does not install without curl, bubblewrap and socat. The bridge still names `sudo apt-get install -y bubblewrap socat` when the sandbox programs are missing.
- One option on Mac and Windows (unreleased): part 2 shows only Option Always On, with a small button under it, "Always On did not install?" (`claude-code-rescue`). Pressing it shows the Option One Session card, and part 3 then also shows the One Session line. "Choose one option." and the One Session card are not in the normal view. The Linux tab keeps both options and has no rescue button. The same holds for `engine="codex"` and `engine="grok"`.
