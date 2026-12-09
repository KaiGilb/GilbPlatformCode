---
unit: style-studio
kind: changed
audience: developer
breaking: false
action: none
pr: 375
---
Check & export now judges the accent used as text (links, outline buttons, active tabs) at 4.5:1 on paper, and on surface when it differs, in light and dark. When it fails, one line names the ratio ("Accent as text: 3.0:1, needs 4.5:1") and a button "Make it readable" moves only the accent, as little as needed, through the normal apply path (paper and ink stay). It does not switch Save off.
