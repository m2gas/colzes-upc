# 05: Acronym+numeral matching, 3-tier default fallback, compact JSON & bounded list_exams

**Status:** resolved
**Blocked by:** none

**Problem:** Common UPC shorthand (`F1`, `M1`, `M2`, `PRO1`, `PRO2`, `MMI`) fails local matching and triggers a 7–15 s `liveLookup`. Default fallback jumps straight from `(school + degree_plan)` to all 22 Schools with no School-only step. `list_exams` is unbounded (up to 316 rows / 13k tokens), `structured()` pretty-prints JSON (+25–35% whitespace tokens), unknown `language` filters silently return empty, and JS `containsAnyWord` runs a 169 ms offset-folding scan on cached texts.

## Acceptance Criteria

- [x] In `src/store/search-text.ts` & `src/store/subject-match.ts`:
  - Support acronym + numeral / prefix + numeral queries (`F1` → `FÍSICA I`, `M2` → `MATEMÀTIQUES II`, `PRO1` → `PROGRAMACIÓ 1`, `MMI` / `MM1` → `MÈTODES MATEMÀTICS I`, `Q2` → `QUÍMICA II`, etc.) while keeping Roman/Arabic equivalence strict (never matching `I` as `II`) and keeping all `test/find-subjects-ranking.test.ts` assertions passing.
  - Optimize `containsAnyWord` so it scans folded tokens directly instead of building full offset maps.
- [x] In `src/tools/find-subjects.ts`:
  - Add a **School-only intermediate fallback** when `(school + degree_plan)` yields 0 matches, before falling back to all Schools (keep all `test/student-default.test.ts` assertions green).
- [x] In `src/tools/set-default.ts`:
  - Improve Degree Plan matching so common plan acronyms/shorthand (`GETI 2022`, `MEI`) match cleanly when unambiguous; preserve all existing `test/student-default.test.ts` assertions.
- [x] In `src/tools/list-exams.ts` & `src/tools/search-exams.ts`:
  - Add optional `limit?: number` to `list_exams` (default `30`, `0` = unlimited) and include `total_exams: number` and `cached_count: number` in the output (keep existing `test/list-exams.test.ts` passing).
  - When `language` is passed and isn't a recognized ISO 639-2 code or `LANGUAGE_ALIASES` key, include a helpful `note` naming the supported codes (`cat`, `spa`, `eng`) instead of silently returning empty.
- [x] In `src/tools/context.ts`:
  - Change `structured()` from `JSON.stringify(data, null, 2)` to `JSON.stringify(data)`.
- [x] Add tests in `test/fast-matching-and-lists.test.ts`, append a decision-log entry to `docs/decision-log.md`, and run `npm run typecheck && npm test`.

## Comments

- Implemented on branch `fast-exams/05-matching-defaults-and-compact-lists`.
- Added shorthand `(stem, numeral)` parsing in `src/store/subject-match.ts` (attached Arabic digits, attached Roman `I–VIII`, two-token `MM 1`/`MM I`, strict numerals in fuzzy fallback) and single-pass folded token scanning in `containsAnyWord` (`src/store/search-text.ts`).
- Added School-only intermediate fallback in `src/tools/find-subjects.ts`, acronym+year and `MEI`/`MUEI` Degree Plan matching in `src/store/search-text.ts` + `src/tools/set-default.ts`, bounded `list_exams` (`limit` default `30`, `0` unlimited) with `total_exams`/`cached_count`, unknown-`language` `note` in `list_exams` and `search_exams`, and compact JSON in `structured()`.
- Added `test/fast-matching-and-lists.test.ts` and appended the decision-log entry in `docs/decision-log.md`.
