---
unit: starter-app
kind: feature
audience: developer
breaking: false
action: none
pr: PRNUM
---
A new app made from the starter is connected to the App Style Studio from the start: the starter's sheets, sign-in card, notes, panels and menu drawer read the style's windows (`--gs-window-*`), and its headings and title read the style's heading font (`--gs-font-heading`). With no style loaded nothing looks different. The starter app (`apps/starter-app`) also runs `styleAppFonts()`, so the fonts a style names show on the next reload with no prompt run. Version 0.1.2.
