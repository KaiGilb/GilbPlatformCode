---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 330
---
The client (0.4.2) exports the reason codes bridge 0.5.0 gives when it refuses a ship or a signing (`RELEASE_REASONS`, `ReleaseReason`, `releaseReasonOf(json)`) and reads the new `release` verdict of the `/v1/actions/requests` answer (`ReleaseState`, `releaseStateOf(json)`), so an app can show a card live in Safari when the bridge window proves itself, say why when it does not, and offer to pair again on `relay-repair-needed`. Nothing else changes; a bridge before 0.5.0 sends no verdict and `releaseStateOf` gives null. Version 0.4.2.
