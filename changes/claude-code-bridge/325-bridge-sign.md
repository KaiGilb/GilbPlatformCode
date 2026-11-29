---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 325
---
A code turn in the app's project can now ask the bridge to sign a vendor pull request's bridge file (version 0.4.3, new kind `bridge.sign` with `{ branch, sha, version }`). The bridge makes its own clone and a detached worktree of the app repository, works out the hash of the file itself in a child that cannot read the person's key folders (macOS `sandbox-exec`; the kind is not offered anywhere else), checks that the version is newer than main's and the live one, and shows a card. One click opens a typed confirmation (the person types the first 8 characters of the hash on the page; a chat tool can never confirm); only then does the bridge's own signer, never the pull request's script, read the key and sign. The result is the signature file text, its hash and the key id. New route `POST /v1/actions/confirm`. The host's build now also writes the app repository address (`GILBAPP_REMOTE`) and the live manifest address (`LIVE_SIG_URL`) with `injectBridge({ signRemote, liveSigUrl })`; empty means the signing kind is not offered. `ship.backend` is unchanged.
