# 06: Composite prepare_practice_exam tool, priority wiring & speculative prefetch hooks

**Status:** ready-for-agent
**Blocked by:** 01, 02, 03, 04, 05

**Problem:** Gathering Exams for a Practice Exam currently requires 3 sequential LLM turns (`find_subjects` → `list_exams` → `get_exam × N`), fails late on logged-out sessions, wastes slots on scanned cover-only PDFs or misclassified `unknown`-kind Exams, and doesn't wire the new `login` and `add_practice_exam_solutions` tools, interactive priority lane, or speculative prefetching into the MCP server.

## Acceptance Criteria

- [ ] Wire `RequestPriority` from ticket `01` across `ExamReader` (`read`/`readPdf` → `"interactive"` by default; `prefetchTexts` → `"background"`), `syncSubject` (`"background"`), and `LiveLookup` (`"interactive"`). Update `test/get-exam.test.ts` politeness threshold to ≥235 ms for interactive `get_exam` (keeping `sync_subject` at ≥485 ms).
- [ ] Create `src/tools/prepare-practice-exam.ts` (`registerPreparePracticeExam`):
  - Input: `{ subject: string, kind?: ExamKind, topics?: string[], language?: string, year_from?: number, year_to?: number, school?: string, degree_plan?: string, use_default?: boolean, max_exams?: number (default 3, max 10), prefer_solutions?: boolean, max_chars_per_exam?: number (default 14000, 0 = raw) }`.
  - Resolves Subject using the 3-tier default strategy (`school+plan` → `school` → `all`) with `liveLookup` fallback. Returns `status: "needs_disambiguation"` when ambiguous/unmatched.
  - When resolved Subject has `< 5` Exams, checks same-School same-folded-name `related_older_codes` (and supplements when primary has `<= 1` Exam).
  - Pre-checks `session.status()` with 0 HTTP: returns `status: "needs_login"` immediately when needed candidates are restricted + uncached while logged out, recording blocked Exam IDs for post-login prefetch.
  - Selects top candidates (newest-first, preferring `cached: true`, matching `kind`, topic matches, ≤1 `includes_solutions` unless `prefer_solutions: true`), reads concurrently via `reader.read(..., { priority: "interactive" })`, cleans via `cleanExamText`, skips cover-only scans (`skipped_scanned_ids`) and wrong-kind Exams (oversampling up to `+3` replacements), and returns `{ status: "ready", ... }`.
- [ ] Update `src/tools/index.ts` and `src/app.ts`:
  - Register `registerPreparePracticeExam`, `registerAddPracticeExamSolutions`, and `registerLogin` in `TOOLS`.
  - Wire `PracticeExamRegistry`, `runInteractiveLogin`, `topUpMinAgeMs` (6 h in production, `0` under `VITEST` unless overridden), `session.onLogin` post-login prefetch, and `prefetch` flag (`true` in production, `false` under `VITEST` unless overridden).
  - Update `server.instructions` to guide plain-chat Practice Exam petitions through `prepare_practice_exam` → `save_practice_exam` (Markdown, on-demand solutions via `add_practice_exam_solutions`) and `login`.
- [ ] Wire fire-and-forget TEXT-only `reader.prefetchTexts(...)` hooks into `list_exams` (top 3–5 newest uncached) and single-match `find_subjects` (top 3 newest uncached).
- [ ] Add comprehensive MCP integration tests in `test/prepare-practice-exam.test.ts`, append a decision-log entry to `docs/decision-log.md`, and run `npm run typecheck && npm run build && npm test`.

## Comments
