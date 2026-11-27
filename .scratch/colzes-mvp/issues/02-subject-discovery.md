# 02: Subject discovery: filters, accents, acronyms, `list_degree_plans`

**What to build:** Students can find their Subject the way they actually refer to it. `find_subjects` matches regardless of accents and case ("fisica i" → "FÍSICA I"), by acronym (derived from initials, skipping Catalan/Spanish stopwords, e.g. "ESTRUCTURES DE DADES I ALGORISMES" → "EDA", since UPCommons has no acronym field), and can be filtered by School or Degree Plan. Subjects sharing a name across plans are returned separately, never merged. `list_degree_plans(school?)` lets the agent map "I'm in GETI 2022" to the exact Degree Plan name.

**Blocked by:** 01

**Status:** done

- [x] Accent- and case-insensitive name matching.
- [x] Acronym matching derived from Subject names.
- [x] `school` and `degree_plan` filters on `find_subjects`.
- [x] Same-name Subjects with different codes are returned as separate results.
- [x] `list_degree_plans(school?)` returns Degree Plan names with Exam counts.
- [x] Covered by MCP-boundary tests against the stub fixtures.

## Comments

Done on `ticket/02-subject-discovery`. Notes for later tickets:
- `foldForSearch` now folds accents, case and the Catalan middle dot. `matchName(name, query)` in `src/store/search-text.ts` matches by acronym or by name fragment. The store exposes it to SQL as `colzes_match(name, query)` (0 none, 1 fragment, 2 acronym). `colzes_fold` is still registered.
- Acronyms are derived at query time (`acronymOf`): no schema change, `SCHEMA_VERSION` unchanged.
- `school` / `degree_plan` filters accept an acronym ("ETSEIB", "GETI") or a name fragment. A filtered Subject keeps its full Degree Plans, Schools and Exam count.
- `list_degree_plans(school?)` counts distinct Exams per Degree Plan; with `school`, only Exams also tagged with that School count.
- New fixture `test/fixtures/upcommons/electrotecnia-older-plans.json` (opt-in via `stub.addExams`); `exams.json` is untouched.
