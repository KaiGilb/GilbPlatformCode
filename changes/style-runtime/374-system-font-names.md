---
unit: style-runtime
kind: fix
audience: developer
breaking: false
action: none
pr: 374
---
A font named System Sans, System Serif or System Mono (the Studio's system font names) now means its own font stack in whatever role it fills. Before, the name was written as a quoted family that no computer has, so a heading set to System Sans fell through to the serif stack. Every other font name is written as before. Version 0.2.2.
