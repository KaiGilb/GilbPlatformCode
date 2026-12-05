Needs: time-line

# claude-code-client

The page side of the person's own Claude Code as an app's agent: it pairs with the local bridge, runs a chat turn through it, and relays the tool calls Claude Code makes to the host's platform as the signed-in person.

## What this is

Plain TypeScript, no React, no runtime dependency. `createClaudeCodeClient(config)` returns a client for one signed-in person (the "principal"):

- `probe()` says whether a bridge answers on the person's computer. `pair(code)` trades the short code the bridge printed in the person's terminal for a secret and keeps it; `requestSecret(code)` does the trade without keeping it; `save`, `load`, `readConnected` and `disconnect()` handle the kept secret. `disconnect()` also asks the bridge, best effort, to forget it.
- `sendTurn(messages, opts)` runs one chat turn. First it asks the host's platform to compose the turn (`POST <platformOrigin>/base/ai/claude-code/context`: system prompt and tool list). It hands them to the bridge and streams the answer. When Claude Code calls a tool, the bridge asks this page to run it, and the page sends it to the platform (`POST <platformOrigin>/base/ai/claude-code/tool`) with the host's own sign-in, as the person. A hand-off to another agent comes back as a nested turn on the same bridge.
- `bridgeCommands({ origin, basePath?, bridgeFileUrl?, allowOrigin? })` builds the three lines the person pastes in Terminal (start, install, show the code). `BRIDGE_FILE_NAME` and `BRIDGE_LOCAL_PATH` are the served file name and the place it lives on the person's computer. From 0.1.6 the result also has `windows: { start, install, code }`, the same three lines for PowerShell: `curl.exe -fsSL <url> -o "$HOME\.gilb-claude-code-bridge.mjs"; if ($?) { node "$HOME\.gilb-claude-code-bridge.mjs"[ --install][ --allow-origin <origin>] }` and `node "$HOME\.gilb-claude-code-bridge.mjs" --code`. They run in Windows PowerShell 5.1 (`powershell.exe`: `curl` there is an alias of Invoke-WebRequest, and there is no `&&`) and in PowerShell 7 (`pwsh`). Proof: `.github/workflows/claude-code-windows-commands.yml` runs the exact strings in both on GitHub's `windows-latest` runners, against the Windows bridge; no person has tried them on a Windows PC.
- Errors: `ClaudeCodeBridgeError` (status 0 = no bridge reachable on this computer) and `ClaudeCodePlatformError` (the platform refused).

**It relays vault tool calls that can WRITE, as the signed-in person.** Whatever tools the platform lists for the turn, Claude Code can call them, and the page runs each one with the host's sign-in. Taking this unit means the host accepts that.

**The pairing secret is kept in the `storage` the host gives, by default the browser's `localStorage`** (this origin only; every tab and restart shares it), under the key `<storageNamespace>.claude-code-bridge.<principal>`, with the namespace defaulting to `gilb`. If there is no `localStorage` and no `storage` is given, nothing is kept. The secret is sent only to the bridge. Nothing is written to any vault. No Claude login token is ever seen here.

## What this is not

- Not the bridge. The process on the person's computer and the Vite plugin that serves it are the `claude-code-bridge` unit. This unit only talks to it.
- Not a Connect screen or any other component. Showing the pairing steps is another unit.
- Not a platform. The two routes it calls (`/base/ai/claude-code/context` and `/tool`) must exist on the host's platform.
- Not a way around the host's sign-in: every platform request goes through `getAuthHeaders`.
- Not an Anthropic API client. It cannot run on an API key.

## How to take it

Package: `@kaigilb/gilbplatformcode-claude-code-client`

Take it as a packed copy: from a clone of this repository at a commit, pack the unit and keep the packed file in the app's repository, so every install gets the same bytes with no network fetch.

```sh
git clone https://github.com/KaiGilb/GilbPlatformCode.git
cd GilbPlatformCode && git checkout <commit>
mkdir -p <app>/vendor/gilbplatformcode-claude-code-client
cd units/claude-code-client && npm pack --pack-destination <app>/vendor/gilbplatformcode-claude-code-client
echo <commit> > <app>/vendor/gilbplatformcode-claude-code-client/SOURCE
cd <app> && npm install ./vendor/gilbplatformcode-claude-code-client/kaigilb-gilbplatformcode-claude-code-client-0.1.0.tgz
```

The package ships TypeScript source (`src/`); the host's bundler compiles it. The unit's own tests use the `claude-code-bridge` unit as a dev dependency; the host does not need it for this unit.

## Examples

```ts
import { createClaudeCodeClient, bridgeCommands } from "@kaigilb/gilbplatformcode-claude-code-client";

const client = createClaudeCodeClient({
  principal: "https://person.example.test/base",
  platformOrigin: "https://platform.example.test",
  bridgeUrl: "http://127.0.0.1:47821", // the bridge's loopback URL; see the bridge unit's README
  getAuthHeaders: async (method, url) => ({ authorization: "DPoP ...", dpop: await proofFor(method, url) }),
  invalidateAuth: () => dropCachedProof(),
  storageNamespace: "myapp",
});

if (await client.probe()) {
  await client.pair("ABC-123"); // the code the person read in their terminal
  const reply = await client.sendTurn([{ role: "user", content: "List my vaults." }], {
    thread: "main",
    onEvent: (ev) => console.log(ev.event),
  });
  console.log(reply.content);
}

const { start } = bridgeCommands({ origin: window.location.origin, basePath: "/", allowOrigin: window.location.origin });
```

## The relay window (for Safari)

Safari blocks an https page's direct fetch to `http://127.0.0.1:<port>` (mixed content). The bridge (0.1.7 and later) serves a small window at `/relay`; the client can talk to the bridge through it by postMessage.

- `openRelay()` opens the window. Call it from a click: it calls `window.open` first, before any await, because popup blockers only allow that inside the click. It resolves true when the window said ready (within 10 s), false when the popup was blocked, the bridge has no `/relay` (an older bridge), or the window closed first.
- `relayState()` is `"closed"`, `"opening"` or `"open"`; `onRelayChange(cb)` reports changes and returns the unsubscribe function; `closeRelay()` closes the window.
- While the window is open, every bridge call (`probe`, `bridgeInfo`, pairing, the turn stream, tool answers, the unpair in `disconnect`) goes through it, never also direct. While it is closed, every call is a direct fetch. One internal function, `bridgeRequest`, decides.
- If the person closes the window, open requests fail with "The Claude Code bridge window was closed. Open it again to go on." Through the relay the unpair in `disconnect` has no `keepalive`: it is sent and a failure is ignored. A relayed request with no answer head in 15 s fails like "not reachable"; a stream has no total timeout.
- `directBlocked()` is true when a direct hello throws a TypeError within 1.5 s while the relay is not open. It cannot tell "the browser blocks this" from "the bridge is not running"; the Connect UI combines it with what else it knows.
- Nothing about the relay is kept. After a page reload the person opens it again with a click.
- Browser proof (not `npm test`): `units/claude-code-bridge/scripts/check-relay-client-browser.mjs`.

## Code mode

With a bridge started with `--workspace <folder>` (bridge 0.2.0), a turn can be a code turn: Claude Code reads, edits and runs commands inside that one folder.

- `bridgeInfo()` also returns `codeTurns` and `workspace`. Both are false when the bridge's hello does not say (an older bridge).
- `workspaceInfo()` returns `{ name, path }` of the bridge's code folder, or null when it has none (a 404), or when you are not connected. It needs the pairing and goes through the relay when that is open.
- `bridgeInfo()` also returns `codeMode`: `"full"`, `"files-only"` (native Windows: the code turn can read and write files but not run commands) or `null` (no folder, or an older bridge).
- `chooseWorkspace(suggest?)` opens the system's own folder dialog on the computer the bridge runs on and waits for the person (the bridge allows up to 5 minutes; through the relay this client waits 5 minutes 30 seconds, a direct fetch has no timer). It returns `{ chosen: false }` when the person cancels, or `{ chosen: true, name, path }`; the bridge keeps the folder. `suggest` (default `MyJackfruitCode`) is only a name for a later `createWorkspace`. A refusal (409 a code turn is running, 422 the folder is not fit, 501 no dialog on this computer) throws a `ClaudeCodeBridgeError` with the bridge's own sentence.
- `createWorkspace(name)` makes `~/<name>` on the bridge's computer without a dialog and keeps it as the code folder: `{ name, path }`. 409 when the folder already has files, 400 for a bad name.
- `bridgeInfo()` also returns `access` (0.3.0): `"folder"` (the default), `"computer"` (the bridge was started with `--full-access`: the code turn runs like Claude Code in the person's terminal, and every request is asked of the person through `onApproval`) or `null` (no folder, or an older bridge). Only the command line of the bridge sets it; this client cannot. Show it plainly when it is `"computer"`. `bridgeInfo().webHop` (0.4.7) is `1` only when the hello says exactly the number 1 (the bridge can run the research hand-off's web hop); any other value leaves it off.
- `listProjects()` returns `{ name, modified }[]` (the direct subfolders of the bridge's code folder) and `createProject(name)` makes one (bridge 0.3.0). `sendTurn` takes `project` (code mode): the turn runs inside that subfolder, the kept Claude Code session is per project and thread (its stored key encodes each part, `mode-code/<project>/<thread>`, so a project and a thread containing `/` never collide), and the reply carries `project`. Both go through the relay when it is open.
- `preview(project)` (0.3.15, bridge 0.3.22+) asks the bridge to copy the project's built app and serve it read-only on its pinned port. It never throws: `{ ok: true, url, project, folder }`, or `{ ok: false, code, message?, port? }` with `code` one of `bad-project`, `no-build`, `build-too-large`, `closing`, `no-port`, `bad-port`, `port-in-use`, `origin-paired`, `build-changed`, `no-preview-place` (the bridge's own), `unsupported` (a bridge older than 0.3.22), `unpaired`, `unreachable` (no answer, or the relay window went away) and `failed` (any other refusal, including a 409 code this client does not know). Show `message` when there is one. Call it on every press of Open: the bridge serves a copy made at each call. It goes through the relay when that is open.
- `sendTurn` takes `client: { preview: true }` (0.3.15): tell the bridge this page shows an Open button, so a code turn asks the agent to build. Only `preview === true` is sent; false, missing and any other field send no `client` key.
- `sendTurn` sends the platform at most `MAX_USER_TEXT` (24,000) characters of the last message as `userText` (0.3.16, `capUserText`): the platform's route refuses more, and reads that field only for a named role and a vault mention. The bridge still gets the whole message.
- 0.3.1: an `approval_request` the client drops as malformed but that has a usable string `id` (non-empty, 128 characters at most) is answered "no" to the bridge, so the bridge does not wait out its timeout. One without a usable `id` is left. `notice` may now also say "Request holds a field named constructor/prototype."
- The reply of a computer-access code turn has `access: "computer"`; other replies leave it out. `files_changed` still lists only the code folder: changes outside it are not listed. `approval_request` carries any `tool` and a `summary` of up to 200000 characters (the bridge never cuts it; the app shows a long one folded, the person can open the whole text, and approving approves all of it; the client drops a longer one, a `detail` over 200 and a `notice` over 400, as malformed), so show them as they come, whole.
- The reply of a files-only code turn has `codeMode: "files-only"`; other replies leave it out. Show it plainly: this turn could not run commands.
- `sendTurn` takes `mode: "code"` (default `"chat"`) and `approval`: `"session"` (default; the person approved once) or `"each-write"` (the bridge asks before each write and each command). A hand-off's nested turn is always a chat turn and never carries either.
- `onApproval(req)` is called with `{ id, tool, summary, detail?, notice? }` when the bridge asks (for a command, `summary` is the command and `detail` the model's description; `notice` holds the bridge's own lines, "Host: …" for a WebFetch and "Path contains non-ASCII characters: …" for a path with such characters, and is kept apart from `detail` so a description cannot pass for it: show it as the bridge's words). Resolve true to allow. With no `onApproval`, or one that throws or rejects, the answer is no. The turn keeps reading while the person decides. When the bridge closes a question (answered, timed out, the turn ended), the wait for your handler stops and nothing is posted for it, so a handler that never settles cannot hold the turn. An `approval_request` whose `tool` is not 1 to 128 of `A-Za-z0-9_-` is dropped as malformed. Research hand-off (0.4.7): the client lists `ask_agent_research` for the model only when a handler is given (the bridge asks the person through an `approval_request`, scope `once` only, before any web search; without a handler the card cannot show). That question reaches `onApproval` on a chat turn like any other, and the client never sends a scope the bridge did not offer. The research card carries the whole brief in `summary` (lines `Search the web for: …`, `Purpose: …`, then `Must have: …` and `Must avoid: …` when given) and has no `detail`: the brief is what leaves for the web, and a `detail` over 200 characters would be dropped by the client.
- New events for `onEvent`, code turns only. A malformed one is dropped:
  - `code_activity` `{ tool, summary }`
  - `code_tool_error` `{ tool, summary, text }`
  - `files_changed` `{ added, changed, removed, addedCount, changedCount, removedCount, truncated }`
  - `approval_request` `{ id, tool, summary }` and `approval_done` `{ id, allow }`
- A code turn and a chat turn of one thread keep separate session ids: a code session lives in the code folder and cannot be resumed into the chat one.

## Model, effort and coding hand-offs (0.3.5)

`sendTurn` options `model`, `effort` and `delegateCoding` (all optional) are passed to the bridge (bridge 0.3.5 and later; an older bridge ignores them).

- `model`: `opus`, `sonnet`, `haiku`, `fable` (the `MODEL_ALIASES` export) or a full name matching `/^claude-[a-z0-9][a-z0-9.-]{0,62}$/`. Chat and code turns.
- `effort`: `low`, `medium`, `high`, `xhigh`, `max` (the `EFFORTS` export). Chat and code turns.
- `delegateCoding: true`: code turns only; the model hands coding jobs to a Sonnet subagent and checks its work.
- Any other value throws a `ClaudeCodeBridgeError` (status 400: "That model is not allowed.", "That effort is not allowed.", "delegateCoding is only for code turns.") before any request is made. The bridge checks the same rules again.
- A hand-off's nested turn does not carry them; the bridge gives it its parent's model and effort.
- The reply carries `effort` and `delegateCoding` when the bridge says how it ran the turn.
- `bridgeInfo()` has `options: { models, efforts, delegateCoding }` when the bridge sends it (0.3.5 and later) and no `options` key otherwise, so a page can show only what this bridge supports.
- `bridgeInfo().options.approvals` (0.3.10) is `{ mode: "sandboxed" }` or absent: commands run without asking inside the OS sandbox (bridge 0.3.13, macOS and Linux computer mode).
- `updateBridge({ check?, timeoutMs? })` (0.3.11, bridge 0.3.16) updates the bridge from the app: `POST /v1/update` over the same path as a turn (the pairing secret; the relay window when open). `{ check: true }` answers `{ check, current, latest, available }`. An install answers `{ updated: true, from, to, restart, cameBack }`: with `restart: "automatic"` it polls `bridgeInfo()` every second (up to `timeoutMs`, default 60 s) until the build is `to`; `"manual"` means the person stops the window and starts it again. A refusal throws `BridgeUpdateError` (`status`, `code` such as `TurnRunning`, `UpdateSignature`, `UpdateOff`, and the bridge's own text). `bridgeInfo().update` is `{ supported, supervised, canWrite, busy }`, absent on an older bridge and for a caller that is not paired (the bridge, 0.3.16, tells only a paired caller; `bridgeInfo()` sends the pairing secret when it has one).
- `bridgeInfo().options` keeps only the models `sendTurn` would send (an alias or a full `claude-...` name) and the five efforts; other strings in the hello are dropped.

## Running turns (0.3.2)

For a page that can lose track of a turn (a remount, a reload). These need bridge 0.3.2; against an older bridge each degrades as noted. Everything is additive.

- `sendTurn(messages, { signal })`: aborting the signal closes the stream, which makes the bridge stop Claude Code for that turn. The promise rejects with a `ClaudeCodeBridgeError` (status 499, "The turn was stopped."). Through the relay the client posts `gilb-bridge-abort`.
- When the relay window is open the client also posts `gilb-bridge-bye` on `pagehide`, so the window drops every request this page still has open and the bridge stops those turns.
- New `onEvent` events:
  - `turn_started` `{ turnId, startedAt, mode, project }`, the first event of a turn (an older bridge sends none).
  - `heartbeat` `{ at }` (ISO time), one for each keepalive the bridge sends while a turn's stream is open.
  - `time_left` `{ value }` (0.4.0, needs bridge 0.4.0), in every mode: the agent's own estimate of the time until it needs the person (`value` is one of the seven of `units/time-line`: `1 min` to `5 hours +`; the `TimeValue` type and `isTimeValue` are exported). It comes during a turn, as soon as the agent writes the line `[Time until I need you: <value>]`, before the turn's reply. Only the person's own turn passes it: a hand-off's nested turn drops it. A malformed one (no object, no valid `value`) is dropped, never thrown; only `value` is passed on, never any other key. The client does not de-duplicate (the bridge does). An older client drops it; a newer client with an older bridge never gets it.
  - `tool_start` `{ name, at }` when a platform tool call begins, before it returns (`tool` follows when it does).
  - A hand-off's nested turn now shows: its `code_activity`, `code_tool_error`, `tool_start` and `tool` events carry `hop: true`. Nothing else about the existing events changed.
- A 429 `CodeTurnRunning` from the bridge throws `BridgeTurnRunningError` (a `ClaudeCodeBridgeError` with status 429; `name` `"BridgeTurnRunningError"`; the bridge's own sentence as `message`; fields `code`, `project` (string or null), `ownTurn` (boolean), `turnId`, `startedAt`). From bridge 0.3.4 the bridge names the running turn only to its own pairing: `ownTurn` is `true` and `turnId` and `startedAt` are strings; for a turn of another pairing `ownTurn` is `false` and both are `undefined`. A bridge older than 0.3.4 does not say `ownTurn`; the client then gives `false` and still passes on the `turnId` the bridge sent. Other 429s and errors are unchanged. When `ownTurn` is true the page can use `turnId` to follow the running turn and queue its message.
- `listTurns()` returns the turns running for this pairing as `RunningTurn[]` (`{ turnId, mode, project, startedAt, lastActivityAt, lastActivity, toolCalls, handoffs }`). An older bridge (404) gives `[]`. Needs the pairing; goes through the relay when it is open.
- `cancelTurn(turnId)` asks the bridge to stop one of this pairing's turns and resolves true when it did; false for a turn that is not running, belongs to another pairing, or a bridge without the route (404). The stopped turn's own `sendTurn` rejects with the bridge's "The turn was cancelled.".
- `bridgePost(path, body)` (0.4.1) POSTs JSON to one of the bridge's approval routes (`/v1/settings/{requests,grant,decline,grants,revoke}`, `/v1/actions/{requests,approve,decline,status,confirm}`; the list is `BRIDGE_POST_PATHS`) with the pairing's secret, which the caller never sees; direct or through the open relay. It resolves `{ status, json }` for any HTTP status (a 4xx is the bridge's sentence; `json` is null for a non-JSON body) and throws `ClaudeCodeBridgeError` for any other path (before a request is made), when not paired (401), or when the bridge cannot be reached (status 0). The bridge, not the client, decides what a relay pairing may do.

## Tool calls for the page (0.3.3)

A host that needs to know what each platform tool call was (for example to show the records an agent wrote) reads it from `onEvent`; no wrapping of `fetch` is needed. Both events cover the person's own turn and a hand-off's nested turn (those carry `hop: true`, as before).

- `tool_start` `{ name, at, callId, args, role? }`
- `tool` `{ name, ok, callId, args, answer?, answerTruncated?, role? }`
- `callId` is the bridge's id for the call and pairs a `tool_start` with its `tool`. `args` is the tool input as the model sent it, parsed (the raw text if it is not JSON). `answer` is what the page got back from the platform, parsed (the text if it is not JSON); a failed call gives its `{ error }`. For the call that asks for a hand-off, `answer` is the hand-off's final answer. `role` is the hand-off agent's role, set only on a hand-off's nested calls.
- If the answer is over 256 KB (`TOOL_ANSWER_EVENT_CAP`, in characters), `answer` is `undefined` and `answerTruncated` is `true`.
- These go to the page's `onEvent` only. Nothing about them is sent to the bridge or anywhere else; the bridge-bound and platform-bound request bodies are unchanged. The existing fields (`name`, `ok`, `at`, `hop`) are unchanged, so an older consumer still works. `answer` is taken before any slipped text is appended.

## The research hand-off (0.4.7)

GilbPlatform's `/context` answer may carry `research: { v: 1, tool: { name: "ask_agent_research", description, inputSchema } }`. The client reads it strictly (`v` exactly 1, a `tool` object named exactly `ask_agent_research`; anything else is no offer) and lists that tool in a turn's `tools` only when ALL hold: the offer was read this turn; this turn's fresh `GET /v1/hello` says `webHop` is the number 1 (one extra local GET per turn that has an offer); the turn is a chat turn (not code mode, not live); the caller passed `onApproval` (see "What the host must supply"); and the platform's own list does not already have that name. When the model calls it, the client adds `webHop: 1` to that one `/tool` body (never to any other call). The platform answers with a hop; the hop must be exactly the research hop (`via` `ask_agent_research`, `tools` an empty array, `web` exactly `{ v: 1 }`), and no other hand-off may carry a `web` key; otherwise the hop is closed, no nested turn starts and the call answers `{ error: "the Agent's run failed", role, reason: "The research hand-off did not match its contract, so no web search was started.", next }`. A valid hop runs as a nested turn with `web: 1` and no tools. The model gets back only the checked findings: the run's final text must be exactly `{ role: "Agent.Research", answered, findings, dropped, opened, note }` with the fixed note, at most 10 findings (each exactly `claim`, `address`, `quote`, `period`, `dateRead`, with the bridge's limits) and at most 20 opened addresses; anything else becomes the answer `{ role: "Agent.Research", answered: "no", findings: [], dropped: 0, opened: [], note }`. A nested turn that fails keeps the usual hand-off error.

## Slipping a message into a running turn

`sendTurn` takes an optional `takeSlipped`. When a top-level tool answer is about to go back to Claude Code, the client calls it and, if it returns messages, appends them after that tool's own result (`slippedSuffix`) and emits a `slipped` event with their ids. The text rides on the next top-level tool answer only: a hand-off's nested turn never takes it. A turn that makes no more tool calls never calls `takeSlipped`; the host then sends the message after the turn.

## What the host must supply

- `principal`: who is signed in. An empty principal is "nobody": nothing connects.
- `platformOrigin`: the platform the two routes live on.
- `getAuthHeaders(method, url)`: the headers (DPoP proof and authorization) for ONE request. Called per request, so a proof is bound to that method and URL.
- `bridgeUrl`: REQUIRED. The bridge's loopback URL on the person's computer, as the bridge unit's README gives it (the bridge listens on its default port 47821 unless started with `--port`). There is no default; leaving it out is a type error and `createClaudeCodeClient` throws `bridgeUrl is required`.
- `invalidateAuth?`: called on a 401 so the host can drop its cached proof before the one retry.
- `storage?`: where the pairing secret is kept (default `localStorage`).
- `storageNamespace?`: the key prefix (default `gilb`). Pass the namespace your app already uses if people are already connected.
- `startCommand?`: the command told to the person when no bridge answers; a string or a function.
- `errorText?`: turns a failed platform response into a sentence.
- For `bridgeCommands`: the app's origin, where it serves the bridge file from, and `allowOrigin` (REQUIRED in practice: the bridge ships with no allowed origins, so without it the bridge refuses the page).

## Do not

- Do not put a vault host, a person, a store, a key or a bridge address in `src/`. `npm run check:host-agnostic` refuses `gilb.com`, `veda.`, `localhost`, `127.0.0.1` and `w3id.org` there. The bridge address comes in as `bridgeUrl`.
- Do not add a default `bridgeUrl` back.
- Do not send the pairing secret anywhere but the bridge, and do not write it to a vault.
- Do not let the page call the platform without `getAuthHeaders`; the bridge must never hold a platform credential.
- Do not fix or tidy behaviour here while it is an extraction (RuleGpcunitSameBehaviour). A fix is its own change.

## Wrong readings

- "It only reads." No. The tools it relays can write, as the signed-in person.
- "The secret lives on the server." No. It is in the page's `storage` (by default `localStorage`) and, hashed, in the bridge.
- "It works without the bridge unit." It needs a running bridge, but not the bridge unit's code: the unit is a dev dependency for the tests only.
- "`bridgeUrl` falls back to the usual address." It did before this unit; it no longer does.
- "The tests prove it works with the real `claude`." No. The end-to-end test runs the real bridge against the bridge unit's `fake-claude.mjs`. The live CLI is checked by hand.

## Where it came from

Repository `KaiGilb/gilb-claude-code`, tag v0.2.0, commit `3b032c0c6710faa8d24c5fd4848d82e6d5c73c3e`: `src/client.ts`, `src/commands.ts`, `src/client.test.ts`, `src/client.e2e.test.ts`, `src/commands.test.ts` and `test-setup.ts`. `src/index.ts` exports the two source files (v0.2.0 also exported the Connect component and badge, which are other units).

Changed on the way in, and only this: `bridgeUrl` is required and `DEFAULT_BRIDGE_URL` is gone (it was `http://127.0.0.1:47821`), with a runtime error when it is missing; two comments that named the loopback address or the Gilb origin are reworded. Tests: import paths now name the bridge unit; tests that relied on the default pass `bridgeUrl`; the test of the default address became a test that `bridgeUrl` is required; Gilb host names used as inputs are `*.example.test`; one `!` for the stricter frame tsconfig; the setup file no longer calls the React test cleanup (no component here).

Changelog: 0.5.1: a turn that waits for a place on the bridge (bridge 0.6.1) is passed on as a `turn_queued` event `{ position, waiting, running, limit, message }`; show `message` under the reply until `turn_started` arrives. 0.5.0: `git_saved` (`GitSaved`: `commit` 40-hex or null, `files`, `skipped` `[{ path, reason }]`, `pushed: "no-link"`) and `git_error` (`{ reason }`) events after a code turn's answer, `sendTurn` option `gitIdentity` (code turns only), `gitSync({ project?, sync? })` for the per-project save switch, and `bridgeInfo().options.git` (`{ save: true, push }`), all for bridge 0.6.0; `git_saved.outside` / `git_error.outside` (true) mark the save of changes made outside the chat, which the bridge makes before the turn runs; `git_saved.recovered` lists lock files the bridge removed because its own record proved its own killed git left them; a malformed git event is dropped, and a `git_error` never fails the turn. 0.4.8: the page gets the Claude plan's limit readings (`rate_limits` turn event and the hello's limits, validated, ids dropped) and each answer's `replyStats` (time, steps, tokens per model, helpers, web, API-price equivalent). 0.4.7: the research hand-off in chat turns (see "The research hand-off"): `ask_agent_research` is listed only with the platform's offer, a bridge whose hello has `webHop` 1 (`bridgeInfo().webHop`), a chat turn and an `onApproval` handler; the `/tool` call carries `webHop: 1`; the hop must match the research contract and runs as a nested turn with `web: 1`; the model gets only the strictly checked findings. 0.4.6: a live job's reply carries `budgetSpent: true` again: the first reply and every later `reply` event have it when their own frame says so, or when a platform call of that job (also inside a hand-off) was the platform's "used all its tool rounds" refusal since the last reply; that mark is told once, `sendInput` answered 202 clears it, and a late refusal of an older platform turn does not count after it. The kept session now follows a live job: each later `reply` and each `sendInput` 202 add one row to what it covers (found by the job's turn id, also after a reload), so the next turn resumes the same Claude session. The stored entry may carry `turnId` and `seq`; one-shot entries are unchanged. A `budget_spent` event alone marks no live reply. 0.4.5: `sendInput(turnId, text)` also sends `platformTurnId`, a fresh id in GilbPlatform's turn id pattern with every message (a message of the person is a new person turn for the platform, which counts its 600 rounds per turnId); the bridge (0.5.4) makes it the job's current one, so a job that spent its 600 rounds works again after the person's next message. A platform tool call that may have reached the platform and got no definite answer (the page's request died or was unloaded, the answer's body broke or is not JSON, a 502/503/504/520-527 with no JSON of the platform's own) now tells the AI "The platform gave no answer. The call may or may not have run. Check the result on the platform before you repeat it." (exported `PLATFORM_NO_ANSWER`) instead of the browser's own error text; the page never repeats the call. Any JSON error of the platform, the 401 path and a failure before the request was sent (`getAuthHeaders` throws) keep their text; a Stop posts nothing. A hand-off whose nested turn was cut off after it started says the Agent may have done part of its work (HAND_OFF_FAILED_NEXT stays); one refused before it started keeps its text. A re-attached page (attachTurn) now runs the job's platform calls as the person (it used to answer each with an error): it claims each call first (`POST /v1/tool-claim`), runs it with the fields from the claim and answers with its `pageId`; a 409 or 404 on the claim does nothing and emits no tool events. sendTurn uses the same runner. A live turn sends `pageId` and `toolContext` and only with a bridge whose hello has BOTH `liveTurns` and `toolClaims` (asked with one fresh `GET /v1/hello` per live turn; otherwise the turn runs one-shot as in 0.4.3). `bridgeInfo().toolClaims`. A page of another sign-in, or one that cannot read the principal hash the bridge names on attach, claims nothing. `userText` of a call is the job's texts (`jobUserText`): first text (at most 8,000 units when they do not all fit), then the newest later texts that fit MAX_USER_TEXT, older ones left out whole. A live turn's claim, tool answer and approval answer are posted again (0.2 s doubling to 2 s) after a network error, a 5xx or an unreadable answer, with the same bytes (the claim with one random `claimId` per call), until the bridge gives a definite answer, the turn is left or it ends: the tool is never run again, and an approval is never answered with another choice. A 404 or 409 on the tool answer means the call is closed and is dropped quietly; the job goes on. A call starts at most once per page object. 0.4.4 (signed with the bridge 0.5.3, never shipped): Stop before the first frame stops the job: a live `sendTurn` posts a random `clientRef` with the turn, and an abort (or Disconnect) before the page has read the turn's id cancels by that `clientRef`. A live turn ends with exactly one `turn_end` (the bridge's own, or the client's when the stream ended on an error; the second is dropped). `bridgeInfo().liveTurns` is `true` when the bridge (0.5.3 or later) runs live turns; ask for `live: true` only then. Against a bridge that ignores `live` (frames without any `id:`), a live `sendTurn` behaves exactly like a non-live one: it resolves with the last reply, makes no re-attach, and sends no `link`, `turn_gone` or `turn_end` event. The chat shows background work as a status line with Stop; replies arrive at each CLI result. `sendTurn` option `live: true` (code turns only; with mode "chat" it throws 400 "live is only for code turns."; needs a bridge with live turns): `sendTurn` resolves at the FIRST reply, which carries `turnId` and `live: true`, while background work may still run; the stream is read on in the background and a dropped stream is re-attached by itself (1, 2, 4, 8, 16, 30, 30 ... s, back to 1 s after a frame). Aborting `signal`, and Disconnect, also call `cancelTurn` for a live turn (a closed stream alone only detaches). New `onEvent` events, each with `turnId` (a malformed one is dropped, never thrown): `reply` (every reply after the first, with its `seq`), `bg_status` `{ running, tasks }`, `bg_died` `{ taskId?, description?, reason }`, `turn_end` `{ code, signal, reason }`, `gap` `{ dropped }`, `turn_gone` `{ message }` (404: "This job ended: the bridge restarted." when the bridge says nothing), `link` `{ state: "attached" | "reconnecting" }`. `attachTurn(turnId, { after?, onEvent, onApproval?, thread, signal? })` returns `{ done, nudge() }`: reads a live turn again after a reload with the same loop as a live `sendTurn`; `nudge()` skips the wait before the next re-attach, `nudgeLive()` does it for every live turn this client reads (call them on visibilitychange and online). Config `seqStore` (`get(turnId)`, `set(turnId, seq)`; default in memory, an app may back it with sessionStorage): every frame whose seq is not above the stored one is dropped before any handling, so a replayed `tool_request` never runs twice. `sendInput(turnId, text)` (the person's next message into the running session; `sent`, `queued` with the bridge's notice, `ending`, `gone`; text cut like a new turn's text). `listTurns()` items of a live turn carry `live`, `lastSeq`, `background`. 0.4.3: `sessionWillResume(thread, messageCount, { mode, project })` says beforehand whether `sendTurn` will resume a kept session (then only the newest message reaches the agent); `sendTurn` uses the same rule, the one owner of it; `sessionKey` also returns the turn's mode and cleaned project. 0.4.2: `RELEASE_REASONS`, `ReleaseReason`, `ReleaseState`, `releaseReasonOf(json)` and `releaseStateOf(json)` (bridge 0.5.0: the reason codes a refused approval carries, and the `release` verdict `/v1/actions/requests` answers; a relay pairing may approve a ship or a signing when the bridge window proves itself, and `relay-repair-needed` means the person pairs again). 0.4.1: `bridgePost(path, body)` and `BRIDGE_POST_PATHS` (the bridge's `/v1/settings/*` and `/v1/actions/*` routes, with the pairing's authentication). 0.4.0: new `onEvent` event `time_left` `{ value }` (bridge 0.4.0; see "Running turns"); exports `isTimeValue` and the type `TimeValue`; the unit now depends on `units/time-line`. 0.3.13: `openFolder(project?)` and `bridgeInfo().openFolder` (bridge 0.3.18, opens the code folder or a project in Finder / Explorer). 0.3.12: `bridgeInfo()` sends the pairing secret when paired, so a paired page sees `hello.update`. 0.3.11: `updateBridge()` and `bridgeInfo().update` (bridge 0.3.16, self-update). 0.3.10: `bridgeInfo().options.approvals` is `{ mode: "sandboxed" }` when the bridge (0.3.13) runs computer mode inside the OS sandbox, and absent otherwise (Windows, folder mode, an older bridge, any other value); `options` is also returned when the hello has only `web` or `approvals` (`models` and `efforts` are then empty). 0.3.9: an `approval_request` may carry `scopes` (`["once","turn"]` or `["once"]`, bridge 0.3.12); `onApproval` may resolve `{ allow: true, scope: "turn" }` and the client POSTs `scope` (only when the bridge offered "turn"; a refusal never carries one); `approval_done` carries `scope`; `bridgeInfo().options.web` reports `{ search, fetch }`. A plain `true` or `false` works as before. 0.3.8: an `approval_request` summary may be up to 200000 characters (a longer one is still dropped as malformed). The app shows a long summary folded; the person can open the whole text, and approving approves all of it. 0.3.7: the reply carries `usage` (`TurnUsage`: `model`, `contextWindow`, and any valid token counts) when the bridge sends one; a bad count is dropped and a missing or invalid context window leaves `usage` off (an older bridge sends none). 0.3.5: `sendTurn` options `model`, `effort`, `delegateCoding`; `bridgeInfo()` exposes `options`; the reply carries `effort` and `delegateCoding`; exports `MODEL_ALIASES`, `EFFORTS`. 0.3.4: `BridgeTurnRunningError` gains `ownTurn` (boolean); `turnId` and `startedAt` may be `undefined` (the running turn is someone else's; bridge 0.3.4). 0.3.3: `tool_start` and `tool` events carry `callId`, `args`, and (on `tool`) `answer` / `answerTruncated` (over 256 KB), plus `role` on a hand-off's calls (see "Tool calls for the page"). 0.3.2: `sendTurn` `signal`; `turn_started`, `heartbeat`, `tool_start` events and `hop: true` on a hand-off's activity; `BridgeTurnRunningError`; `listTurns()` and `cancelTurn()`; `gilb-bridge-bye` on `pagehide` (see "Running turns").
