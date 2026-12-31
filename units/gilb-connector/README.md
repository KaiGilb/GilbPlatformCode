# gilb-connector

A stdio MCP server. Claude Code — in a terminal, or inside Obsidian through Claudian — uses it to work as Kai-Zen, Jackfruit, and the other GilbPlatform agents, on GilbPlatform vaults. By default it signs in as its own Connected AI. A person has a user vault. An AI has its own user vault. Permissions are granted to that AI vault.

The file a person runs is `connector/gilb-connector.mjs`: one file, no npm dependencies, Node 18 or newer. stdout is protocol only. Logs go to stderr.

## Install

Download the file from the app that serves it:

```sh
curl -fsSL '<your app>/gilb-connector.mjs' -o ~/.gilb-connector.mjs
```

Or copy `connector/gilb-connector.mjs` to `~/.gilb-connector.mjs`. Then:

```sh
claude mcp add --scope user GilbPlatform -- node ~/.gilb-connector.mjs
```

`--scope user` makes it work in every folder, also in Claudian.

If you added it under the old name, remove that entry. The key and the binding are kept:

```sh
claude mcp remove gilb
```

The first run creates this AI's key under `~/.gilb-connector/` (the directory is private to you, and the key file is readable only by you) and prints its Client ID on stderr. Registration is not access. In GilbApp:

1. Open your vault.
2. Open **Connect AI**.
3. Name and mint an AI vault.
4. Paste this Client ID. **Bind AI**.
5. Grant the AI vault **Read** and **Write** on the vaults it should work in.

Call any tool again after Bind, or after a grant. You do not have to restart Claude Code. Until this AI is bound, every tool except whoami tells you to bind it, and the Client ID is on its own line. After it is bound, a vault it cannot read or write is named, and the answer tells you to grant the AI vault. `gilbplatform_whoami` reports the connector version, the client id, the mode (`ai`), the principal, `state: not bound` or `state: bound`, and `vaults:` (the selected vaults, or `none`). Do not choose 'don't ask again' for gilbplatform_use_vault: every vault switch stays the person's decision. A vault you make with create_vault is selected for the session at once; one made inside a hand-off is selected when the hand-off ends. If this AI can reach exactly one vault besides its own, that vault is selected automatically.

Repeat `--vault` for each vault the AI should start in. The id is that vault's address (it starts with `https`). Once this AI is bound, the connector keeps one platform turn for the life of the process. Until then, each call asks the door again. The AI's sign-in stays in memory and renews itself. It is not written to disk.

The server name is `GilbPlatform`, so Claude Code's slash command is `/mcp__GilbPlatform__agent`.

## Serve it from your app

```ts
import { gilbConnectorFile, connectorInstallCommands } from "@kaigilb/gilbplatformcode-gilb-connector/vite";
```

```ts
plugins: [gilbConnectorFile()]
```

In dev it answers `<base>gilb-connector.mjs`. `<base>` is Vite's base. A build emits `gilb-connector.mjs` next to the other assets. The bytes are the connector file, unchanged.

`connectorInstallCommands(url)` gives the two lines a guide shows: the curl download, and `claude mcp add --scope user GilbPlatform -- node ~/.gilb-connector.mjs`.

## Sign in as this computer

`--as me` is the alternative: this computer's own Gilb sign-in, not an AI vault. It does not create a key under `~/.gilb-connector/` and it does not register an AI client.

```sh
gilb-computer add
claude mcp add --scope user GilbPlatform -- node ~/.gilb-connector.mjs --as me --vault <your vault>
```

`gilb-computer add` asks you to approve this computer once in GilbApp. Restart Claude Code after you approve it. Until then, every tool answers that this computer is not connected yet.

## Terminal

Start `claude` in a terminal. The `GilbPlatform` server from `claude mcp add` is already there. Type `use GilbPlatform`.

`/mcp__GilbPlatform__agent` starts the chat as Kai-Zen and gives Claude the agent's standing instructions. Ask it to work the plan in the vault you named.

- `gilbplatform_whoami` reports the connector version, the Client ID, the mode, the principal, whether this AI is bound, and the selected vaults.
- `gilbplatform_use_vault` selects a vault the person named. Claude Code asks the person to allow that call; their yes is what selects it. A vault you make with create_vault is selected for the session at once; one made inside a hand-off is selected when the hand-off ends.
- `gilbplatform_call_status` takes a `callId` from an answer that said `outcome: "unknown"`. If that call carried an idempotency key it sends the same request again with the same key and returns the platform's answer; otherwise it says what is known and to read the record back first.
- `gilbplatform_upload_file` uploads one file from this computer into a selected vault and returns its address, sha256 and size. Inputs: `path` (required), `vault` (needed when more than one vault is selected), `folder`, `name`. The vault must be one the person chose: selected with `gilbplatform_use_vault`, named with `--vault`, or made by `create_vault` in this process. A vault the connector picked only because it was the one vault listed is refused until the person selects it. The vault's host must be the origin's parent domain or below it (for `https://id.gilb.com`: `gilb.com` and its subdomains); any other host is refused before the file is opened. The file must sit inside the folder the connector runs in, or a folder given with `--upload-root`. Hidden files and folders (a name starting with a dot), names that look like keys or secrets (any segment, any case, containing apikey, api-key, api_key, password, passwd, secret, credential, token, private, service-account, serviceaccount, wallet, seed-phrase, mnemonic or aws-key; ending .pem .key .p12 .pfx .keystore .jks .npmrc .netrc .asc or .gpg; or `id_*` with no extension, and `id_rsa*`, `id_ed25519*`), any file or folder named `Confidential` (any case) below the root, and links that lead outside are refused before the file is opened. Allowed: png, jpg, jpeg, webp, gif, svg, pdf, txt, md, csv, json; at most 25 MB. The upload is sent once to the vault's own host (a 401 is retried once; nothing else is, so a file is never stored twice). The AI vault needs Write on the vault. The server gives the uploading AI read access to its own file; whether the person can read it depends on their grants on that vault.
- `gilbplatform_agent` switches the agent (any tag the platform lists, for example `Jackfruit`) and returns that agent's standing, so the model can follow it.
- `gilbplatform_task` sets the person's request. The platform loads standing from that text.

When the person names a vault to work in, call gilbplatform_use_vault with the name they used before any other tool on that vault. Do not choose 'don't ask again' for gilbplatform_use_vault: every vault switch stays the person's decision. A vault you make with create_vault is selected for the session at once; one made inside a hand-off is selected when the hand-off ends. If this AI can reach exactly one vault besides its own, that vault is selected automatically.

A long run does not stop at the server's turn limits. When the server answers that a turn has used all its tool rounds, or has handed over as many times as one turn may, it has refused the call before running it. The connector then starts a fresh platform turn and sends the same call once more, and writes one line to stderr. It does this at most 40 times per process (after that the answer says to start a new chat), and never inside a hand-off. It sends the call again only once, and never for Agent.Concept (a mint is not safe to repeat), nor for a `run_named_role` whose role name contains "concept" (Agent.Concept, or a bare Concept the server may resolve to it) or looks like an address, or whose role cannot be read. Such a call still gets a fresh turn but is not sent again: the answer says the turn was renewed, that the call did not run, and to call it again (after a check if unsure) instead of "stop". Since the W4.4 change (Kai, Q17/Q18) this holds for Agent.Concept too, whether it is the connector's own agent or a hand-off: a turn limit no longer makes it wait for the person's next message. The one thing that does is the person's daily limit of term packages (30 a day, counted by the server for the person): when a Concept hand-off closes with the server's word that this limit (or the person's term quota) was reached, a local flag stops every further Agent.Concept call (`run_named_role` for Concept, `ask_agent_concept`) from being sent. They answer `conceptPaused` ("Agent.Concept reached the daily limit of term packages for this person, so it stopped; the concept needs were not lost. Carry on with other work. Tell the person in plain words that the daily limit is reached and that Agent.Concept can go on later. ...") until `gilbplatform_task` is called with the person's next message, which clears the flag. A connector that is itself Agent.Concept stops sending `mint_term`, `mint_taxa` and `change_term` after the server answers one of them with ConceptDailyLimitReached or MintQuotaReached, until the next `gilbplatform_task`; its reads keep working. A hand-off that is already running keeps its own turn.

Connector 0.6.13: one new read-only tool, `read_own_card`. It takes no input and sends `GET <identity origin>/base/ai/own-card`, signed like the connector's other platform calls. A bound app (an AI vault) gets `{vault, card}` for its own vault, for example to set `a:statedBy` on what it writes. A connector that signs in as a person gets the route's refusal and one sentence saying it has no app card; 401 answers "not signed in" and 503 answers "your card could not be read; nothing was made". It writes nothing and keeps nothing. Download the new `~/.gilb-connector.mjs` to get it.

Connector 0.6.16: a hand-off that writes ontology never runs on a small model. The test is the tool list (`mint_term`, `mint_taxa`, `change_term` or `refuse_term`, offered only to Agent.Concept), not a role name. Claude Code runs it with `--model opus` whatever `--hop-model` says, and is stopped if its start message names a Haiku or Sonnet model ("Ontology is written only with Opus, and this computer's Claude Code started <model> instead. Nothing was written."). Codex runs it with `-m` the newest `gpt-<version>-sol` of Codex's own model list (read with `codex app-server`, 10 s limit, only when such a hand-off needs it; a good list is kept while the connector runs, a failure never). With no Sol model, or a list that cannot be read, the hand-off does not start and nothing is written. Other hand-offs and research runs are unchanged. Known limit: when your own terminal session is itself Agent.Concept, the connector cannot see or set that session's model; start it on Opus (Claude) or a Sol model (Codex) yourself.

Connector 0.6.15: a Claude hand-off now runs as your own Claude Code would, in the folder of your session and under your own Claude Code settings, instead of with no tools. See "What a hand-off may do on your computer". Set `GILB_HOP_LOCAL_TOOLS=0` to keep the old behaviour. Download the new `~/.gilb-connector.mjs` to get it.

Connector 0.6.14: when it publishes an app, the connector prints one more line about the app's AppResource vault, the vault GilbPlatform makes for every app at its first publish: `AppResource vault: <address>`, or `AppResource vault not made: <reason>` when the platform could not make it. The publish itself is not changed. Download the new `~/.gilb-connector.mjs` to get it.

Connector 0.6.12 (as on the 0.5 release line, with client 0.5.5): a hand-off's answer carries `handoffsLeft`, `roundsLeft` and `warning` when the server's `hop_done` reply has them (an older server sends none, and the answer is as before). A limit answer's `part`, `why` and `reason` (strings) are kept in the connector's own "this turn had used all its tool rounds ..." answer; the turn is renewed exactly as before.

Connector 0.6.9: a hand-off's temp folder (`gilb-hop-*`, whose `tools.json` can hold the person's text) no longer stays behind. It goes when the start of the program fails, when the terminal is closed (SIGHUP) and when the connector crashes. `tools.json` goes at once when a hand-off is stopped. A program that ignores SIGTERM is ended with SIGKILL after 5 seconds. At start the connector removes folders an earlier run left: only real folders with that exact name form, owned by this user, closed to others, in which nothing changed for 24 hours. On Windows the owner cannot be read, so nothing is removed at start. A connector ended with SIGKILL, or a power cut, still leaves its folder until a later start.

Connector 0.6.8: `publish` and `publish --dry-run` now list, before anything is sent, every outside host in the built files that the live site's policy would block, and print the `gilb-site.json` to paste. The warning never stops a publish. A `gilb-site.json` that is not valid JSON, has the wrong shape, or is spelled with other letter case (`Gilb-Site.json`) stops the publish before any network call. A real publish now prints the outside-hosts lines before the address and the state, which stay the last two lines.

Connector 0.6.7: (1) a Connected AI whose Client ID is bound now says `state: bound` when the platform's prompt names it as "You are the AI <ai vault>, acting for <person>." (the platform writes that sentence instead of "That person is identified as" since GilbPlatform #791); before, it said "not bound" while it printed "acting for". (2) Only the identity sentence in its place, right after "You talk with one signed-in person. ", names the principal and the person; a later copy of either sentence (in standing text or a selected vault id) is ignored.

Connector 0.6.6: Agent.Concept goes on by itself after a turn limit (the connector renews the turn, also when the connector is itself Agent.Concept), and stops only when the platform says the person's daily limit of term packages is reached. (0.6.5 was already in use with different code, so this change carries a new number.)

Connector 0.6.5: (1) the vault the person chose comes back on the next turn of the same Claude session: it is remembered per session (`GILB_CLAUDE_SESSION_ID`, or the parent process when there is none), and vault ids compare without a trailing slash. (2) `gilbplatform_whoami` says "acting for" the person when the platform names one. (3) `publish` retries once, after a few seconds and with a new ticket, when a Cloudflare 5xx refuses it and the platform says nothing was admitted; if that also fails it reports the failure as before.

Connector 0.6.4: when the platform refuses the AI's sign-in, the answer now quotes the platform's reason (cut to 200 characters) after the code, for example `This AI could not sign in to GilbPlatform. (invalid_client) The platform said: "..."`. When that reason names `iat`, `nbf`, `exp` or the clock, it adds: "This computer's clock may be wrong. Sync it (Windows: Settings › Time & language › Date & time › Sync now), then try again."

Connector 0.6.3: safer writes when the network times out. (1) A connect that times out or finds no route (`ETIMEDOUT`, `EHOSTUNREACH`, `ENETUNREACH` with syscall `connect`, including inside an `AggregateError`) proves nothing reached the server, so the call is tried again on the same 1 to 30 s ladder as a refused connection. The same code on a read or write (no `connect` syscall) is still an unknown outcome and is never sent again. (2) `write_plan_card` in write mode gets one idempotency key per call (a key you send is kept), and every retry of that call sends the same key. `write_plan_table` has no such field, so it gets none. (3) A write that was sent and got no answer now answers `{ outcome: "unknown", callId, tool, sentAt, idempotencyKey?, next }` (the old `error` sentence stays). The new tool `gilbplatform_call_status({ callId })` sends a keyed call again with the same key and returns the platform's answer; for a call with no key it says what is known and to read the record back first. The connector keeps these calls in memory only, at most 200. (4) When Agent.Concept is paused because the turn's round budget was reached, the answer now says that, and that the concept needs were not lost, instead of "mint limit". (5) A hand-off's answer carries a `refused` list with the refusal sentences (`notWritten[].reason`) the server gave to its writes, word for word. (6) Agent.Concept hand-offs get 30 minutes like the level agents.

Connector 0.6.2: a cut on tool rounds or hand-offs no longer leaves the person blocked. (1) A `run_named_role` for Agent.Concept (or any call that is not re-sent) refused at the turn limit now renews the turn and answers "the turn was renewed; call it again if it did not run, check with a read first" instead of "stop"; the call itself is still never re-sent. (2) A hand-off cut at the round ceiling renews the turn for every role; a cut Concept hand-off also pauses further Agent.Concept calls until the person's next message, so renewal cannot be used to mint past the per-turn limit. (3) Before a `run_named_role` is sent, if the /tool calls this process has sent on the turn plus 60 per open hand-off (and the new one) pass 240, a new turn starts first; the server sends no round count, so the connector counts its own calls (a hand-off's own rounds are not seen). (4) Every skipped renewal writes one stderr line with its reason ("turn not renewed: ..."). (5) `gilbplatform_use_vault` also matches the vault's display name, ignoring case, spaces and punctuation ("PictureRecords 20" finds picturerecords20), and the same for the host's first label; two matches still give the ambiguity answer.

Connector 0.6.1: a hand-off past the 4 that may run at once now waits in a first-in, first-out line instead of being refused. At most 12 may wait; a 13th is refused with a sentence naming 4 and 12. A call waits at most 20 minutes (`HOP_QUEUE_MAX_WAIT_MS`), then is refused with how long it waited and how many were ahead. Nothing is sent to the server while a call waits, so the call starts under the turn that is current when it starts, and its answer ends with "(waited 3 min 10 s for a free hand-off slot)". A call its client cancels leaves the line. The time-limit note a hand-off is given no longer invites it to skip a check: it says "You have up to N minutes. Do every step your standard names, including its checks and read-backs. If you cannot finish in time, stop at a step boundary and say which steps are done and which are not; never skip a check to finish sooner." The hand-off clock line says the same.

Connector 0.6.0: Codex can run hand-offs (--hop-cli codex), on the person's ChatGPT sign-in only. On Windows the connector starts codex.exe directly and stops the whole process tree when a hand-off ends. Hand-offs see a clock in every tool answer. resources/list answers an empty list.

Connector 0.5.8: gilbplatform_upload_file sends to the vault's own root exactly as the platform listed it (`/vault` for a user vault, `/base` for a system vault) instead of always `/base`, which the vault door refused with 403 for a user vault.

Connector 0.5.9: rides out a GilbPlatform restart: sign-in and reads retry a 5xx or network error for about 60 s, then say the platform is restarting, never 'could not sign in'; a failed sign-in is no longer remembered.

Connector 0.5.10: a hand-off that runs out of time says its writes so far are saved and the rest can be handed over again in smaller parts, instead of 'do not call this hand-off again'.

Connector 0.5.15: planning hand-offs no longer stop after 5 fresh turns (a long chat may start up to 40); your vault choice survives a reconnect (/mcp) in the same chat, but a new chat starts with no vault and a vault picked automatically is never remembered; the Solution and Stakeholder agents get 30 minutes per hand-off.

Connector 0.5.14: reads now ride out a platform restart (they are tried again, then say it is restarting); a write that gets no answer says it may have run and to read it back before sending it again, and is never sent twice; level agents (VDT, Outcome, Architect, Scaling, ValueDeliveryStep) get 30 minutes per hand-off, others 15, and the time-limit note no longer tells an agent to skip required reads.

Connector 0.5.13: publish puts a built folder on https://<name>.pages.dev.

Connector 0.5.12: a hand-off is told its time limit, and one stopped for time returns the calls it made and its last words.

Connector 0.5.11: whoami reports the connector version; a vault made inside a hand-off is selected when the hand-off ends.

Connector 0.5.7: a hand-off that runs out of tool rounds now says its answer is partial, is closed on its own turn, and the next call starts on a fresh turn. Detail: when the server cuts a hand-off, it is closed on its own turn, and its answer carries a `cut` field saying the answer is partial. The next call then starts on a fresh turn (within the same 5-per-process limit, never for Agent.Concept, never inside a hand-off); nothing is re-sent.

A hand-off to another agent runs as a nested `claude` on your Claude subscription: its own tools, one level only, up to four at a time, each at most 15 minutes. The nested connector gets the same `--as` and `--profile`, so it uses the same AI identity.

## Codex

Codex can run hand-offs too. Install on macOS or Linux (replace `<address>` with the connector address your guide shows):

```sh
curl -fsSL '<address>' -o ~/.gilb-connector.mjs
codex mcp add GilbPlatform -- node ~/.gilb-connector.mjs --hop-cli codex
```

On Windows, in PowerShell:

```powershell
Invoke-WebRequest -UseBasicParsing -Uri '<address>' -OutFile "$HOME\.gilb-connector.mjs"
codex mcp add GilbPlatform -- node "$HOME\.gilb-connector.mjs" --hop-cli codex
```

Then start `codex`. The AI's display name now defaults to `Codex on <machine>` with `--hop-cli codex`, so `--name` is optional. For a second AI on the same computer add `--profile NAME` (lower-case letters, digits and dashes, up to 20) and call the server `gilb-NAME`.

A hand-off then runs as `codex exec` on your ChatGPT sign-in. Run `codex login` and choose Sign in with ChatGPT first. Before every hand-off the connector asks `codex doctor`, and it refuses the hand-off if Codex is on an API key or the answer cannot be read.

Then open `~/.codex/config.toml` (on Windows `$HOME\.codex\config.toml`). Under `[mcp_servers.GilbPlatform]` add:

```toml
startup_timeout_sec = 90
tool_timeout_sec = 2000
```

A hand-off can take up to 30 minutes, so Codex has to wait that long for a tool answer.

Codex reads the tool list once, when it starts. After Bind, and after you switch agent, restart Codex — or turn on `mcp_tool_list_changed` under `[features]` in `~/.codex/config.toml` so Codex reads the list again by itself (a Codex feature still marked under development).

Each hand-off tells the agent how much time it has used, so it stops only when time is really short.

The nested Codex gets no shell, no other agents and no web search. `OPENAI_*`, `AZURE_OPENAI_*`, `CODEX_API_*` and `CODEX_API_KEY` are removed from its environment. The default stays Claude Code.

## Claudian

Claudian runs Claude Code. It reads the same Claude Code MCP configuration, so the `claude mcp add` line above is the Claudian install too. There is nothing else to add inside Obsidian. Open a Claudian chat and use `/mcp__GilbPlatform__agent` the same way.

## Looking things up on the web (ask_agent_research)

`ask_agent_research` lets the AI look something up on the web and get back findings it can check. It shows only when the platform offers it, and only when Claude Code runs the hand-offs. The run sees only the brief it is given. It has WebSearch, `open_page` and `save_findings` and nothing else, and `open_page` opens only addresses its own search returned. Each finding comes back with its address, a quote from the page and the date it was read. `--no-web` or `GILB_NO_WEB=1` turns it off.

## What a hand-off may do on your computer

A hand-off from Claude Code runs `claude -p` on this computer, in the folder your session runs in (the connector's working folder), with your own Claude Code settings: its normal tools, your allow and deny rules, your sandbox and your hooks. The hand-off's own files stay in a temporary folder. The vault tools of the agent are added to those, and `--strict-mcp-config` keeps every other MCP server out.

- Default mode (`default`): the hand-off does only what your settings already allow, and it does not ask you. Anything else is refused.
- `GILB_HOP_PERMISSION_MODE`: `default`, `acceptEdits` or `bypassPermissions`. Any other value counts as `default` and the connector writes one warning line on stderr. `bypassPermissions` lets an agent run any command your user account can, so set it only when you accept that.
- `GILB_HOP_LOCAL_TOOLS=0`: the hand-off has no local tools and runs in a temporary folder, as before 0.6.15.

Both variables are read only from the connector's own environment (the environment of the Claude Code session that started it). A tool argument, the platform or the model cannot set them. Research hand-offs (`ask_agent_research`) and Codex hand-offs are not changed. A hand-off still cannot hand off again.

What the hand-off is not offered: the tools that start another agent or schedule work for later (`Agent`, `Task`, `Workflow`, `ScheduleWakeup`, `CronCreate`, `CronDelete`, `CronList`, `RemoteTrigger`), and `SendMessage` and `ListAgents`, which reach your other Claude sessions on this computer.

How it ends: on macOS and Linux the hand-off runs in a process group of its own, and a stop (the time limit, a cancel, your Ctrl-C, SIGTERM, SIGHUP, the end of your session, or a normal exit of the connector) ends the whole group, so a shell program it started goes too. If the connector itself is killed without a chance to clean up (SIGKILL, a crash), the hand-off notices within about 35 seconds (it waits 30 seconds for a sign of life, so a stopped terminal or a busy computer does not end a healthy hand-off) that the connector's heartbeat stopped and ends itself. On Windows the hand-off's process tree is ended as before. A hand-off that leaves a program running in the background does not answer until that program ends or the time limit stops it. Known limit: if the agent's own claude has to be force-killed, a command it started may be left running.

What the connector cannot know: it cannot see how your own session was started. A hand-off can therefore have more than a session in plan mode, or one started with fewer tools. With `bypassPermissions` it can read any file and any environment variable your account can, and it could start another Claude itself.

## What it can do

- Work a Kai-Zen Planguage plan, or hand that work to Jackfruit or another listed agent, in the vaults you named and granted to the AI vault.
- Call the tools the platform gives that agent (the list it returns, unchanged — listing vaults, listing and reading records, running a named role, and the rest).
- Run each hand-off as Claude Code on this computer, on your Claude subscription, not on an API key.

## What it cannot do

- It cannot create a vault unless the person allows it. In GilbApp, open the AI vault, open Connect AI, and turn on **This AI may create vaults**. A vault it then creates sits inside the AI vault, the person gets Read, Write and Control on it, and it is selected for the session at once. Without that switch, create the vault in GilbApp, grant the AI vault Read and Write on it, and select it with `gilbplatform_use_vault` (or pass its id with `--vault`).
- It cannot reach a vault the AI vault was not granted. Grant the AI vault Read and Write on that vault in GilbApp (the vault chip, not the person chip).
- With `--as me`, it cannot sign in if this computer was never approved. Run `gilb-computer add`, approve it in GilbApp, and restart Claude Code.
- It will not run a hand-off on an API key. Those variables are removed from the nested Claude Code process, and a run that is not your Claude subscription is stopped.
- A hand-off cannot hand off again.
- By default a hand-off can use your local Claude Code tools only as far as your own settings allow (see above).

## Images on your GilbApp credit

Connector 0.7.0: two tools, only when the connector is signed in as an AI (never with `--as me`). You first let this AI use your credit at https://gilb.com/app/?credit=add.

- `credit_left` tells the balance, about what one image costs and the images on their way. It spends nothing.
- `make_image` takes `words`, `file` (a new `.png` or `.jpg` in the project folder), `agreed_price_usd` (the price for each image you said yes to), and optionally `shape` (`wide`, `tall`, `square`) and `vault` (needed when more than one vault is selected). It writes the file, saves a copy in the selected vault, tells GilbApp it is saved, and answers with what it cost and what is left.

The AI is told to ask you once for each product before the first image. The platform never sees that yes: it enforces the switch, the balance and the price, not the question.

- Before any credit is used: the file name is checked (inside the folder, not hidden, not like a key, no link on the way, nothing there yet), a vault you chose is selected, and the AI may write there.
- A price more than one cent above `agreed_price_usd` makes nothing.
- A request id is kept in `~/.gilb-connector/<profile>/paid-images/` before the platform is asked. It is bound to the platform, the AI, you, the folder, the file name without its ending, the words and the shape. The same call after a stop, a lost answer or a restart gives the same image and charges nothing new. The words are not kept.
- One call waits about 40 seconds for the image. Not ready: the same call again fetches it. With a slow network the whole call can take longer; a host that cuts it off loses nothing.
- GilbApp saves an image itself after 15 minutes. After that the connector only says where it is.
- A hand-off has both tools and writes in your session's folder.

## Publish an app

The connector is installed, and this AI has signed in once. Then:

```sh
node gilb-connector.mjs publish --dir <built folder> --name <name>
```

That publishes the built folder. The live address is `https://<name>.pages.dev`. `--dry-run` only lists what would be sent.

One retry: when the Worker answers `hosting_failed` with a Cloudflare HTTP 5xx and says nothing was admitted, `publish` waits about four seconds, asks for a new ticket and tries once more. It never retries after something was admitted, on a 4xx, or a second time. If the retry fails, the report is the same as without it. The "5xx" and "nothing admitted" are read from the Worker's message text, because its answer has no field for them.

## Read from an outside service

By default a live site loads scripts, style sheets (and inline style), fonts, frames, forms and `<base>` only from itself. Pictures and calls may also go to the platform's own domain (`https://gilb.com` and `https://*.gilb.com`, https and the default port only). Any other host is blocked live, even if it works on your computer. `publish` checks the built files for you and lists each outside host that would be blocked, before it sends anything. It is a warning only. The publish goes on.

To allow a host, put a file called `gilb-site.json` at the top of the built folder. With Vite, put it in `public/gilb-site.json`. The name must be exactly that, in lower case.

```json
{ "outside": { "connect": ["https://api.example.org"], "images": ["https://img.example.org", "https://*.archive.org"], "upstreams": [ { "name": "tides", "origin": "https://data.example.com", "paths": ["/v1/"], "redirects": [], "perSecond": 2 } ] } }
```

There are two ways.

- `connect` and `images`: use these when the service allows calls from a browser. `connect` is for calls from your code. `images` is for pictures. `https://*.archive.org` means any subdomain, but not `archive.org` itself. A plain `http://` address never works.
- `upstreams`: use this when the service does not allow browser calls. The platform fetches for you. Your app calls `https://id.gilb.com/ext/site/<site name>/<upstream name>/<path>` and never the service itself. A picture that comes this way needs `<img crossorigin="anonymous">`.

Scripts, style sheets, fonts and frames from outside can not be declared. Bundle them in the app. This includes the platform's own domain: it is allowed for pictures and for https calls on the default port, and nothing else. A script, style sheet, font or frame from it, or `http://` or a port on it, is reported with the note to bundle it. A form `action` or `formaction` and a `<base href>` that point at another host can not be declared either, and are reported.

`musicbrainz.org` can only be listed under `connect` or `images`, not as an upstream (the platform refuses it there). An upstream path that does not end in a slash matches only that path and what lies under it: `/v1` matches `/v1` and `/v1/x`, not `/v10` or `/v1-admin`; `/v1/` matches everything under `/v1/`.

A service that redirects to another host needs that host declared too. For example, pictures from `coverartarchive.org` redirect to `archive.org` and to `*.archive.org`, so list all three in `images`. WebSockets (`ws://` and `wss://`) can not be declared. A secret key must never be in the app or in an address, because the built files and `gilb-site.json` are public.

The local check: run `publish --dry-run --dir <built folder> --name <name>`. It prints what the site declares, then a `WARNING` for each host that is not declared, then a line you can paste into `gilb-site.json`. In a script, a link and a call look alike, so a host found only in a script is marked "in a script (a plain link is fine)": a plain link is not blocked, so declare only the hosts the app calls or shows pictures from. An address with a port that points at this computer is listed on its own, because it will not work live. A host with a port can not be declared, and an upstream is reached at its `/ext/site/` address, so neither is put in the suggested file. The suggested file always passes the platform's rule: it leaves out, with a note on that host's line, a name ending in `.localhost`, `.local`, `.internal`, `.test`, `.example`, `.invalid` and the like, an IP address or an IP-helper name (such as `nip.io`), a name with a bad part (an underscore, for example), a one-part name, a platform host, a port, `http` and `ws`. Each list holds at most 20 hosts, with your existing entries first; when more are left out, one line says how many. The check also reads form `action` and `formaction`, `<base href>`, `<body background>`, `image-set(...)`, an iframe `srcdoc`, names with non-ASCII letters (read as `xn--` names) and escaped HTML or CSS. It cannot see an address the app puts together at run time. The full rules for `gilb-site.json` are checked by the platform when you publish, not by this check.

What the check can not see: an address the app puts together at run time (a host built from parts or a template), an address written with escaped letters such as `\x68ttps://...`, and a service that redirects to another host (list the host it redirects to as well; the platform will not tell you before the site is live). In a script it reads `http(s)://` and `ws(s)://` addresses and a quoted string that starts with `//` and a host name with a dot, such as `"//cdn.example.org/x"`.

After a real publish: if the site declared something and the platform's answer has no `outside` part, `publish` prints a `WARNING` before the address and state lines: the platform that answered does not know outside hosts yet, so the live site still blocks them. If the answer has `outside`, one line says how many hosts and upstreams were accepted. The address and state stay the last two lines, and the exit code does not change.

## Options

| Flag | Default | Meaning |
| --- | --- | --- |
| `--as` | `ai` | `ai` signs in as this Connected AI. `me` signs in as this computer. |
| `--name` | `Claude Code on <this machine's name>`, or `Codex on <this machine's name>` with `--hop-cli codex` | Display name sent when the AI client is registered. |
| `--agent` | `Kai-Zen` | Agent tag for this process |
| `--origin` | `https://id.gilb.com` | GilbPlatform door. |
| `--vault` | none | Vault id. Repeat the flag for more than one. |
| `--profile` | `default` for an AI; this computer's profile for `--as me` | Which AI key to use, or which computer profile. |
| `--claude` | `claude` | Claude Code CLI used for a hand-off |
| `--hop-cli` | `claude` | `claude` or `codex`: which CLI runs a hand-off. `codex` runs only on a ChatGPT sign-in. |
| `--codex` | `codex` | Codex CLI used for a hand-off |
| `--upload-root` | the folder the connector runs in | Another folder `gilbplatform_upload_file` may read from. Repeat the flag for more than one. |
| `--hop-model` | none | Model name for a hand-off's Claude Code, passed as `--model` (for example a faster one). 1 to 64 letters, digits, dots or dashes, starting with a letter or digit; anything else is refused at start. Unset: Claude Code's own default. Also `GILB_CONNECTOR_HOP_MODEL`. |
| `--no-web` | off | Do not offer `ask_agent_research`, the tool that looks things up on the web. Also `GILB_NO_WEB=1`. |

The same settings can be given as `GILB_CONNECTOR_AS`, `GILB_CONNECTOR_NAME`, `GILB_CONNECTOR_AGENT`, `GILB_CONNECTOR_ORIGIN`, `GILB_CONNECTOR_VAULT` (comma-separated), `GILB_CONNECTOR_PROFILE`, `GILB_CONNECTOR_CLAUDE`, `GILB_CONNECTOR_HOP_CLI`, and `GILB_CONNECTOR_CODEX`.

## Build

`src/connector.ts` is the source. `npm run build:connector` writes `connector/gilb-connector.mjs`. That built file is committed, because a person runs it as it is. A test fails if the committed file differs from a fresh build.

Package: `@kaigilb/gilbplatformcode-gilb-connector`
