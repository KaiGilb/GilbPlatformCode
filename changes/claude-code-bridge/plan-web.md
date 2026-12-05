---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 0
---
A plan turn (a top-level chat turn) may now search the web and read pages: it gets WebSearch and WebFetch and no other tool. A search runs without asking; every page is asked of the person first (once, or for the rest of the turn), the same rule as a code turn. A page that shows plan turns must now answer approval_request for them.
