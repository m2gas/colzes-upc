# 05: Acronym+numeral matching, 3-tier default fallback, compact JSON & bounded list_exams

**Status:** ready-for-agent
**Blocked by:** none

**Problem:** Common UPC shorthand (`F1`, `M1`, `M2`, `PRO1`, `PRO2`, `MMI`) fails local matching and triggers a 7–15 s `liveLookup`. Default fallback jumps straight from `(school + degree_plan)` to all 22 Schools with no School-only step. `list_exams` is unbounded (up to 316 rows / 13k tokens), `structured()` pretty-prints JSON (+25–35% whitespace tokens), unknown `language` filters silently return empty, and JS `containsAnyWord` runs a 169 ms offset-folding scan on cached texts.

## Acceptance Criteria

- [ ] In `src/store/search-text.ts` & `src/store/subject-match.ts`:
  - Support acronym + numeral / prefix + numeral queries (`F1` → `FÍSICA I`, `M2` → `MATEMÀTIQUES II`, `PRO1` → `PROGRAMACIÓ 1`, `MMI` / `MM1` → `MÈTODES MATEMÀTICS I`, `Q2` → `QUÍMICA II`, etc.) while keeping Roman/Arabic equivalence strict (never matching `I` as `II`) and keeping all `test/find-subjects-ranking.test.ts` assertions passing.
  - Optimize `containsAnyWord` so it scans folded tokens directly instead of building full offset maps.
- [ ] In `src/tools/find-subjects.ts`:
  - Add a **School-only intermediate fallback** when `(school + degree_plan)` yields 0 matches, before falling back to all Schools (keep all `test/student-default.test.ts` assertions green).
- [ ] In `src/tools/set-default.ts`:
  - Improve Degree Plan matching so common plan acronyms/shorthand (`GETI 2022`, `MEI`) match cleanly when unambiguous; preserve all existing `test/student-default.test.ts` assertions.
- [ ] In `src/tools/list-exams.ts` & `src/tools/search-exams.ts`:
  - Add optional `limit?: number` to `list_exams` (default `30`, `0` = unlimited) and include `total_exams: number` and `cached_count: number` in the output (keep existing `test/list-exams.test.ts` passing).
  - When `language` is passed and isn't a recognized ISO 639-2 code or `LANGUAGE_ALIASES` key, include a helpful `note` naming the supported codes (`cat`, `spa`, `eng`) instead of silently returning empty.
- [ ] In `src/tools/context.ts`:
  - Change `structured()` from `JSON.stringify(data, null, 2)` to `JSON.stringify(data)`.
- [ ] Add tests in `test/fast-matching-and-lists.test.ts`, append a decision-log entry to `docs/decision-log.md`, and run `npm run typecheck && npm test`.

## Comments
