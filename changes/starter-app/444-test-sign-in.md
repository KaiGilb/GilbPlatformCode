---
unit: starter-app
kind: fixed
audience: developer
breaking: false
action: in an app made earlier from the starter, take over src/fake.tsx (signInStore and resetDatabases) and signin 0.2.15, fake-platform 0.1.4 and starter-app 0.1.3
pr: 444
---
starter-app 0.1.3: fake mode now keeps its sign-in apart from the live one, so a live build on the same address no longer picks up a test sign-in.
