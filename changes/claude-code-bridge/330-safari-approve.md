---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 330
---
The bridge (0.5.0) can now let a Safari (relay) pairing ask for, approve and confirm `ship.backend` and `bridge.sign`, when each request carries a signed relay proof. One function, `isReleaseAuthority` in `src/releaseAuthority.ts`, is now the only place that decides; the inline checks in the two books are gone. A relay pairing made through the bridge window from the ship origin gets a 32-byte `relayKey` in its pairing answer (once; kept in the pairings file, mode 0600; never logged). Each relayed request must carry `x-gilb-relay-origin`, `x-gilb-relay-ts`, `x-gilb-relay-nonce` and `x-gilb-relay-mac` (HMAC-SHA256 over method, path, sha256 of the body, origin, nonce, time); the bridge also checks its own Origin and Host, a loopback socket, a 60 s time window and a nonce not seen in 120 s. A relay pairing saved by 0.4.x has no key and is refused `relay-repair-needed`; the person pairs again. Refusals carry `code` (`relay-unproven`, `relay-repair-needed`, `not-key-holder`, `not-owner`, `origin`). Setting grants and direct pairings are unchanged. The bridge window now keeps the relay key to itself (it strips it from the pairing answer before posting to the page), makes the proof headers for each request of the ship origin's page, and is served with `default-src 'self'; frame-ancestors 'none'`, `X-Frame-Options: DENY` and no inline script (the script is `/relay.js`). The key is kept across windows in the bridge origin's localStorage (by a hash of the pairing secret) and is forgotten on unpair or a 401 for that secret. `POST /v1/actions/requests` also answers `release`, the verdict on that request, for the app's cards.
