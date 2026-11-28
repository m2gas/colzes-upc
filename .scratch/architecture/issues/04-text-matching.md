# 04: One text-matching module, and Store clean-up

**Status:** ready-for-agent
**Blocked by:** 01, 03

**Problem:** Roman and Arabic numeral rules, the Catalan "i" rule and offset-preserving folding are copied across `search-text.ts`, `subject-match.ts`, `live-lookup.ts`, `title-parser.ts` and `store.ts`. The `colzes_match` SQL function is registered but no query uses it. `EXAM_KINDS` lives in `seed/`, so the store and tools import sideways into it. `live-lookup.ts` checks `store.getExam` per record although adding Exams dedupes.

- [ ] One module owns folding, tokens, numerals (including the Catalan "i"), acronyms and Subject ranking, with a small interface.
- [ ] `colzes_match` is deleted. The review also calls `matchMemo` dead, but `matchName` still uses it: check, measure, then keep or drop. The unbounded `nameCache` is either bounded or shown to be bounded by the index.
- [ ] `ExamKind` and `EXAM_KINDS` move to a neutral module.
- [ ] `ExamSummary` rows are built in one place, and adding Exams reports what it added, if that really removes the lookup's extra checks.
- [ ] Search results, ranking and parsed kinds are identical on the shipped seed: compare a few hundred real queries (Subject names, acronyms, codes, prefixes, typos) and all 40,904 title parses before and after. Parser version numbers don't change. `find_subjects` isn't slower.

## Comments
