---
unit: claude-code-bridge
kind: feature
audience: developer
breaking: false
action: none
pr: 354
---
The person can choose a model for each kind of job (coding, writing, reading): a turn takes `helpers`, each kind becomes a helper agent (coder, writer, reader) on that model, in code turns and in chat turns (not coding). Only the turn's own helper agents may start and the model the AI names is dropped. The reply says `helpers` and `helpersRan`, and the hello lists `options.helpers`. `delegateCoding: true` still works (coder on sonnet); the coder was called `sonnet-coder` before. The writing and reading sentences now give way to a platform agent the AI is told to use (they start with "When your instructions do not hand ... to a named agent").
