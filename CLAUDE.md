# Instructions for coding agents

Before writing or changing code in this repository, load the coding standards of Agent.Coder (https://appbuilder.gilb.com/base/e/06gf80g4e5xhzfm96gsrtbh8g4) and follow them: its own rules and the rule sets it hands off to.

The set-up is CODING-SETUP.md. Before a change merges to main, run the merge check through its wrapper at the change's last commit. A run passes only on its last line `verdict: PASS, exit 0`. On BREAK, fix and run again, or hand the step back with the run's message lines. On NOT_CHECKED, hand the step back. Never cut the output. Never edit the run log or the wrapper.

Write the commit-message lines the standards ask for: Red:, Spec:, Limit:, Refactor owed:, Spread:, Kept export:, Label: mechanical, and the Grant lines as the Grant rule says. Put in each commit message a line `Standards: Agent.Coder <date you loaded them>`, so the Meter can see which standards a change was written under.
