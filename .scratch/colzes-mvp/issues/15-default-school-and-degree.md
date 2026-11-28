# 15: Remember the student's School and Degree Plan

**What to build:** After the first use of Colzes, the student's School and Degree Plan become the default for every later use, so the agent stops asking "which School / which degree?" and ambiguous Subject names resolve to theirs. (The maintainer's words: "After the first mcp use, the School and the degree should be the default for the next uses".)

**Blocked by:** 02, 10, 14

**Status:** done

- [x] The first use sets it. Once the student's School and Degree Plan are known, Colzes stores both. "Known" means the student said or confirmed them, or they follow unambiguously from the Subject the student chose (exactly one School and one Degree Plan). A Subject is often shared by several, so when it isn't unambiguous the agent asks **once**. Search results alone never set it, and a guess is never stored silently.
- [x] Later uses apply it with no question, across restarts and new sessions and in any client using the same data dir.
- [x] It's a default, not a wall. An explicit `school` or `degree_plan` on a call wins for that call only and doesn't overwrite the default. If nothing matches under the default, Colzes searches everything and says so, so a student can still find another School's Subject. An exact Subject code always works. Live lookup keeps working.
- [x] A later Subject from another School doesn't change the default by itself. The student can change or clear it by asking the agent.
- [x] The tools say when the default was applied, and `status` shows it (or that there is none).
- [x] The `practice_exam` prompt uses it: no question about School or degree when a default settles it, and on the first use it makes sure the default gets stored. Asking about old plan codes should also go away where the default settles it. Keep the prompt short: agent time matters (see the "Faster Practice Exams" decision-log section).
- [x] It survives seed rebuilds (`replaceSeed`) and `SCHEMA_VERSION` bumps, as downloaded Exams do. A stored name the index no longer has is reported and ignored, never an empty result.
- [x] It's private: it lives in the data dir under the rules in `src/private-files.ts`, and is never sent to UPCommons or anywhere else. `colzes logout` keeps it (it isn't part of the session).
- [x] Tests at the MCP boundary, including a restart, an unmatched search, an explicit override, a shared Subject, a change and a clear.
- [x] README, `docs/USER-MANUAL.md` (a new feature section with steps, and the tool count if it changes), and a decision-log section.
- [x] README: a short section for students on when the default is set ("on first use, if your School and Degree Plan are clear from the Subject you choose or from what you say. Many Subjects belong to several degrees; in that case the agent asks you once."), how to change or clear it, and that it never hides other Schools. (Added by the maintainer while this was being built.)

## Comments

**2026-11-28, `ticket/15-default-school-and-degree`:** done. New tool `set_default`; `find_subjects` and `list_degree_plans` apply the default (`use_default: false` skips it), `status` shows it, and the `practice_exam` prompt changes with it. Stored in the store's `meta` table. Tests: `test/student-default.test.ts`. Not done: a check with a real agent that it asks only once (manual F19).
