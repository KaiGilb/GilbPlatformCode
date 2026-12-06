---
unit: claude-code-bridge
kind: fix
audience: developer
breaking: false
action: none
pr: 359
---
The bridge (0.8.2) makes the GitHub push safer. A push try is counted before it starts, so a bridge that dies in the middle of one still backs off. Class `unknown` is tried again 3 times and then the status state is the new `failed`; `rejected` and `too-large` are `failed` too, and the link is marked broken only for `auth` after one new token and for `link-broken`. The page is asked for a token at most once per project per 30 seconds, one request at a time. Each push uses its own empty git config file in its own private folder (mode 0700), and old folders of dead processes are removed at start. The push was tested over http against a local mock of GitHub and has not yet been run against GitHub.
