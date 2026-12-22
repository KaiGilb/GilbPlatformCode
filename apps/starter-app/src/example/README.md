# The example: plants

This folder shows how to build a module and its tests so that another coder can replace it.
- Each module has an entry file (index.ts, index.tsx) with /** */ comments: what you get, what to pass in, which code for which input, the order of problems, each edge case.
- Errors are codes and fields (plants/index.ts), not sentences. The screen puts sentences inside elements that carry data-code and data-field.
- A test imports only from the entry file (".") and checks only what its comment says: codes, fields, values, labels, roles, test ids, data attributes, and also the values a person sees in the shown text. No test compares a sentence.
- The screen uses plants only through its entry file, "../plants".
- Nothing in the app imports this folder; src/sections.tsx does not list it.

Copy the shape for your own modules, then delete src/example/.
