---
unit: signin
kind: feature
audience: developer
breaking: false
action: none
pr: 456
---
signin 0.2.16: `SessionCredential` has two new methods that sign with the held sign-in key. `proofWithoutToken(method, url)` gives the proof for trading the sign-in token for a token to an outside service, and `proofHeadersFor(method, url, accessToken)` gives the two headers for each call made with that new token.
