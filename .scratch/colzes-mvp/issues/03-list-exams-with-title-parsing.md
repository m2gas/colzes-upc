# 03: `list_exams` with title parsing

**What to build:** An agent can list a Subject's Exams and filter them the way students prepare. Each Exam carries its original title plus fields parsed from it: kind (`final` | `partial` | `resit` | `quiz` | `unknown`), optional sequence number ("Partial 2"), and whether it includes solutions. "Control" maps to `quiz`; "reavaluació"/"Reava" to `resit`. Year comes from the issue date. Filters: year range, kind, language. The tool description warns that many Exams have kind `unknown`, so a kind filter can miss real Finals.

**Blocked by:** 01

**Status:** done

- [x] `list_exams(subject_code, year_from?, year_to?, kind?, language?)` returns id, original title, year, kind, sequence, includes-solutions, language, access (open/restricted), UPCommons link, cached yes/no.
- [x] Parsing handles the real title variants recorded in the fixtures; unparseable titles yield `unknown` and the Exam is never dropped.
- [x] No plan-semester or calendar-term parsing.
- [x] Tool description mentions the share of `unknown` kinds.
- [x] Parsing is asserted through `list_exams` results over the recorded real titles.

## Comments

Done on `ticket/03-list-exams`. Notes:
- Parser: `src/seed/title-parser.ts` (pure). It runs in `toExamRecord`, so the seed and future top-ups store `kind`, `sequence`, `includes_solutions` columns (`SCHEMA_VERSION` 2). A seed built before this ticket loads with every kind `unknown`, so rebuild it.
- An all-caps prefix before "(" is treated as the Subject name and ignored, so "CONTROL DIGITAL (Examen, …)" is not a Quiz. Precedence: Recull (bundle) → unknown; then resit > quiz > partial > final. An ordinal before Parcial/Control wins over a number after it ("3r Parcial 1" → Partial 3).
- Not handled yet: the Glossary's bare "Examen 1/2" Partials; no recorded title had that form.
- `list_exams` returns `languages` (an array: one Exam is tagged `cat` + `spa`) and `kind_counts` (every filter except kind), so the agent sees how many Exams are `unknown`. `cached` is always false until ticket 05 adds caching; set it in `Store.listExams`.
- Extra fixtures: `test/fixtures/upcommons/title-variants.json`, not served by default.
