---
unit: starter-app
kind: fix
audience: developer
breaking: false
action: none
pr: PRNUM
---
`take.mjs` now checks that the library clone it runs from is at GitHub's main before it copies anything, and refuses an older clone. A new app taken from an old clone missed what the starter had gained since, such as the connection to the App Style Studio, and nothing said so. The check asks GitHub read only (`git ls-remote`) and writes nothing into the clone; a refusal prints the one command that updates the clone. `--no-update-check` skips the check for offline work and prints a warning.
