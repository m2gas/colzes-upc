# Architecture review, 2026-11-29

Source: an `improve-codebase-architecture` review run by Gemini in Antigravity (`architecture-review-20261129-0000.html`, in a temporary folder, so its content is summarised here and in the issues). The orchestrator checked its main claims against the code before writing the issues. The maintainer asked for everything to be fixed.

Rules for every issue:

- **Behaviour doesn't change** except for the bugs an issue names. Tool names, inputs, outputs, messages, the prompt text, the CLI, the seed's bytes and the store's schema stay the same. Existing tests keep their assertions; a test may change only where it imports something that moved, or for a named bug.
- The review is a starting point, not a spec. If a claim turns out wrong, or a step would make the code worse, don't do it: say so in the issue's Comments and the decision log.
- Judge by the result: less code callers must know, rules in one place, dead code gone. Moving code around, or a pass-through module, doesn't count. Report `src` line counts before and after.

Order: 01, 02 and 03 in parallel. 04 after 01 and 03 are merged.
