---
unit: gilb-connector
kind: feature
audience: developer
breaking: false
action: none
pr: 336
---
`publish` and `publish --dry-run` now list every outside host in the built files that the live site's policy would block, before anything is sent, and print the `gilb-site.json` to paste; an invalid `gilb-site.json` stops the publish before any network call. This is version 0.6.8; download the new `~/.gilb-connector.mjs` to get it.
