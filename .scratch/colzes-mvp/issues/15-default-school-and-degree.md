# 15: Remember the student's School and Degree Plan

**What to build:** After the first use of Colzes, the student's School and Degree Plan become the default for every later use, so the agent stops asking "which School / which degree?" and ambiguous Subject names resolve to theirs. (The maintainer's words: "After the first mcp use, the School and the degree should be the default for the next uses".)

**Blocked by:** 02, 10, 14

**Status:** ready-for-agent

- [ ] The first use sets it. Once the student's School and Degree Plan are known, Colzes stores both. "Known" means the student said or confirmed them, or they follow unambiguously from the Subject the student chose (exactly one School and one Degree Plan). A Subject is often shared by several, so when it isn't unambiguous the agent asks **once**. Search results alone never set it, and a guess is never stored silently.
- [ ] Later uses apply it with no question, across restarts and new sessions and in any client using the same data dir.
- [ ] It's a default, not a wall. An explicit `school` or `degree_plan` on a call wins for that call only and doesn't overwrite the default. If nothing matches under the default, Colzes searches everything and says so, so a student can still find another School's Subject. An exact Subject code always works. Live lookup keeps working.
- [ ] A later Subject from another School doesn't change the default by itself. The student can change or clear it by asking the agent.
- [ ] The tools say when the default was applied, and `status` shows it (or that there is none).
- [ ] The `practice_exam` prompt uses it: no question about School or degree when a default settles it, and on the first use it makes sure the default gets stored. Asking about old plan codes should also go away where the default settles it. Keep the prompt short: agent time matters (see the "Faster Practice Exams" decision-log section).
- [ ] It survives seed rebuilds (`replaceSeed`) and `SCHEMA_VERSION` bumps, as downloaded Exams do. A stored name the index no longer has is reported and ignored, never an empty result.
- [ ] It's private: it lives in the data dir under the rules in `src/private-files.ts`, and is never sent to UPCommons or anywhere else. `colzes logout` keeps it (it isn't part of the session).
- [ ] Tests at the MCP boundary, including a restart, an unmatched search, an explicit override, a shared Subject, a change and a clear.
- [ ] README, `docs/USER-MANUAL.md` (a new feature section with steps, and the tool count if it changes), and a decision-log section.

## Comments
