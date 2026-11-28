# 01: One module for the default School and Degree Plan

**Status:** ready-for-agent
**Blocked by:** none

**Problem:** `src/student-default.ts` only holds wording helpers. The rules live in its callers: `set-default.ts` picks and validates names (importing `store/search-text.ts`), `find-subjects.ts` decides when the default settles a query (importing `SUBJECT_MATCHES`), and `list-degree-plans.ts`, `status.ts` and the prompt each combine the rest.

- [ ] `student-default.ts` owns: picking and validating School and Degree Plan (exact, then acronym, then fragment), what may replace a choice, the scoped Subject search with its fallback and exact-code bypass, the scoped Degree Plan list, and the wording for tools, `status` and the prompt.
- [ ] The callers are thin: no tool imports `store/search-text` or `SUBJECT_MATCHES` for the default's sake. `Store` keeps only plain queries, and loses methods that only existed for one caller if that's simpler.
- [ ] **Bug to fix:** `list_degree_plans` silently ignores a stored School the index no longer has. It should say so, as `find_subjects` and `status` do. Add a test. Also test only one of the two stored names missing (ticket 15 left that untested).

## Comments
