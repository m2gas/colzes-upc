# 07: Streamlined practice_exam prompt (on-demand solutions), ADR 0003 amendment & decision log

**Status:** resolved
**Blocked by:** 03, 04, 06

**Problem:** `src/prompts/practice-exam-text.ts` still steers agents through 4 sequential tool calls, defaults to generating full HTML solutions up front, contains direct contradictions on citations (line 131 vs 40) and solution placement (lines 98–99 vs 40), emits `search_exams`/`sync_subject` guidance even when `topics` is unset, invites an extra `status` call, and asks for `cwd` as `directory`.

## Acceptance Criteria

- [x] Update `src/prompts/practice-exam.ts` & `src/prompts/practice-exam-text.ts`:
  - Support three solution modes: `"on-demand"` (default when omitted/blank), `"yes"` (inline solutions), `"no"` (no solutions), keeping `boolean` backwards-compatible on `PracticeExamInput`.
  - Inject `session.status()` into `practiceExamText()` so if not logged in, the prompt notes the agent can call `login` directly (or ask the student to run `npx colzes login`).
  - Steer HTML mode through the 2-turn fast path: `prepare_practice_exam` (2–3 recent Exams; 6–8 for multi-exam) → `save_practice_exam` (Markdown + `$...$`/`$$...$$`, top-level `source_exam_ids` + 1-based `source_indices`, minimal `<svg>` ≤15 primitives, omit `directory` unless already known) → `add_practice_exam_solutions(exam_handle, ...)` when the student asks for solutions (telegraphic worked solutions, verified once).
  - Fix all 3 prompt contradictions: emit separate-solutions section and inline citations only for `pdf`/`markdown`; omit topic-search instructions when `topics` is unset; remove `status` and `sync_subject` temptations.
- [x] Narrowly amend `docs/adr/0003-colzes-lays-out-practice-exams.md` to record Markdown input on `save_practice_exam` and session-scoped `exam_handle` atomic rewrites via `add_practice_exam_solutions` (never arbitrary paths).
- [x] Append a decision-log entry to `docs/decision-log.md` and update/expand `test/practice-exam-prompt.test.ts`.
- [x] Run `npm run typecheck && npm run build && npm test`.

## Comments

- Implemented on `fast-exams/07-prompt-adrs-and-docs` touching only `src/prompts/*`, `docs/adr/0003-colzes-lays-out-practice-exams.md`, `docs/decision-log.md`, `test/practice-exam-prompt.test.ts`, and this issue file (fully disjoint from ticket `06`).
- Kept `PracticeExamChoices` and exported `PracticeExamInput` alias with `solutions: PracticeExamSolutions | boolean` backwards compatibility, and preserved `test/student-default.test.ts` prompt contracts unmodified.
- Verified with `npm run typecheck && npm run build && npm test` (29/29 test files, 304/304 tests passing).
