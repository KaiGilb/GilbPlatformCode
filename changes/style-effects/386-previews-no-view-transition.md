---
unit: style-effects
kind: fixed
audience: developer
breaking: false
action: none
pr: 386
---
style-effects 0.3.1. The live previews never call `document.startViewTransition` any more: a click in Page Transition, Theme Reveal and Shared Element Transition runs the same in-frame motion as the automatic loop, so the host window is no longer snapshotted and cross-faded. The recipes (`behavior.js`, README, CSS) are unchanged and still use the real API. RECIPE-GUIDE says a preview simulates inside its frame.
