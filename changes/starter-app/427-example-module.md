---
unit: starter-app
kind: docs
audience: developer
breaking: false
action: none
pr: 427
links:
  - https://github.com/KaiGilb/GilbPlatformCode/pull/427
---
The starter app now carries a worked example, `src/example/`, that shows how to write a module another coder can replace: each module has an entry file whose `/** */` comment says what you get, what to pass in and which code for which input; its errors are codes and fields, never sentences; the screen keeps the sentences, inside elements that carry `data-code` and `data-field`; and each test imports only the entry file and checks only codes, fields, values, labels, roles, test ids and data attributes. No app code imports the folder and `src/sections.tsx` does not list it, so it is in no build; `scripts/take.mjs` copies it into each new app. Copy the shape for your own modules, then delete `src/example/`.
