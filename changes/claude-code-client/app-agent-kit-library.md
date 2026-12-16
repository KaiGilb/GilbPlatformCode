---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
claude-code-client 0.6.2: an app runs its own agent by name, and each app gets its own bridge. `findAppAgent({ fetch, appVault, name })` returns the record address of the named Procedure in the app's AppResource vault, for `sendTurn`'s `agentEntry`; `agentRefusalOf(error)` gives the platform's reason when it refuses the pick (`NotYourAgent`), so the app can show it. `bridgeCommands` now takes `appId` and makes the app's own bridge file, state folder, login-item label and port, so one app's Connect command no longer replaces GilbApp's bridge. GilbApp's own call gives exactly the lines it had. An app that gave `allowOrigin` and no `appId` used to get GilbApp's file and port; it now gets its own, made from its origin's host, so a person who already ran that app's old command runs the new one once more.
