# 03: `list_exams` with title parsing

**What to build:** An agent can list a Subject's Exams and filter them the way students prepare. Each Exam carries its original title plus fields parsed from it: kind (`final` | `partial` | `resit` | `quiz` | `unknown`), optional sequence number ("Partial 2"), and whether it includes solutions. "Control" maps to `quiz`; "reavaluació"/"Reava" to `resit`. Year comes from the issue date. Filters: year range, kind, language. The tool description warns that many Exams have kind `unknown`, so a kind filter can miss real Finals.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `list_exams(subject_code, year_from?, year_to?, kind?, language?)` returns id, original title, year, kind, sequence, includes-solutions, language, access (open/restricted), UPCommons link, cached yes/no.
- [ ] Parsing handles the real title variants recorded in the fixtures; unparseable titles yield `unknown` and the Exam is never dropped.
- [ ] No plan-semester or calendar-term parsing.
- [ ] Tool description mentions the share of `unknown` kinds.
- [ ] Parsing is asserted through `list_exams` results over the recorded real titles.
