---
unit: claude-code-client
kind: feature
audience: developer
breaking: false
action: none
pr: 326
---
The client has a new method `bridgePost(path, body)` that POSTs JSON to the bridge's `/v1/settings/*` and `/v1/actions/*` routes with the pairing's own authentication, so the page never holds the secret. Only the ten paths in `BRIDGE_POST_PATHS` are accepted; it returns `{ status, json }` for any HTTP status and throws only when the path is not allowed, the client is not paired, or the bridge cannot be reached. Version 0.4.1.
