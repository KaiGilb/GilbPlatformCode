---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 325
---
A code turn in the app's project can now ask the bridge to sign a vendor pull request's bridge file (version 0.4.3, new kind `bridge.sign` with `{ branch, sha, version }`). The bridge runs no repository code and makes no worktree: it fetches the commit into its own bare cache, reads files with `git cat-file`, unpacks the vendored package in memory, applies its own injector to the package's bridge file and hashes the result itself. It refuses unless the package's bridge file is byte for byte the one GilbPlatformCode has at the commit named in the vendored `SOURCE` (which must be on that repository's main), the lock integrity matches, the repository's update keys are the bridge's own, and the package's injector is the bridge's own (otherwise: "injector changed - install a bridge release with it first"). It checks that the version is newer than main's and the live one, and shows a card with the release-match result. One click opens a second ask (a confirm button); only then does the bridge's own signer, never the pull request's script, read the key and sign; the time limit is a real stop, and the lock is released only when the work has stopped. The result is the signature file text, its hash and the key id. New route `POST /v1/actions/confirm`. The host's build now also writes the app repository address (`GILBAPP_REMOTE`), the GilbPlatformCode address (`PLATFORM_REMOTE`) and the live manifest address (`LIVE_SIG_URL`) with `injectBridge({ signRemote, platformRemote, liveSigUrl })`; empty means the signing kind is not offered, which is also the only platform rule left (macOS). An unknown request kind now lists only the kinds the bridge offers. `ship.backend` is unchanged.
