# 04: Markdown Practice Exam input, forgiving save_practice_exam & on-demand solutions

**Status:** resolved
**Blocked by:** none

**Problem:** Writing JSON-escaped HTML + `\\(...\\)` + full solutions + repeated UUIDs in one `save_practice_exam` call burns 4,000–6,500 output tokens (~55–95 s) before the browser opens, and small agent slips (`"cat"` vs `"ca"`, `<style>` inside `<svg>`, `~` in `directory`) reject the entire call and force a 60 s retry. Opening the page adds a 1.5 s settle delay, and clicking citation links navigates the tab away from the active Practice Exam timer.

## Acceptance Criteria

- [x] Add `src/practice-exam-markdown.ts`:
  - Zero-dependency math-aware Markdown → HTML converter supporting paragraphs, headings (`###`), bold/italic/code, fenced code blocks, ordered/alpha/roman (`1.`, `a)`, `A)`, `i)`) and bullet lists, pipe tables, passthrough `<svg>...</svg>`, and math spans (`$$...$$`, `$...$`, `\[...\]`, `\(...\)`) where raw `<` inside math is escaped to `\lt ` before HTML escaping.
  - Export `sanitizeHtmlFragment(html)` to strip benign wrappers (`<html>`, `<head>`, `<body>`, `<style>`) with warnings while still hard-rejecting dangerous elements (`script`, `iframe`, `object`, `embed`, `form`, `base`, `meta`, `link`) so existing security tests pass.
- [x] Add `src/practice-exam-session.ts` (`PracticeExamRegistry`) and optional `registry?: PracticeExamSessionStore` on `ToolContext.practiceExams` (`src/tools/context.ts`):
  - Maps opaque `exam_handle` (random token) → `{ path, url, page: PracticeExamPage }` in memory for files created by `save_practice_exam` in this server session (capped at 50 entries).
  - Guarantees `add_practice_exam_solutions` can ONLY rewrite files Colzes created in this session (never arbitrary paths).
- [x] Update `src/practice-exam-page.ts`:
  - Support `$` / `$$` alongside `\(` / `\[` in KaTeX `auto-render` delimiters (`$$` before `$`).
  - Add `target="_blank" rel="noopener"` on citation links (keeping existing `test/save-practice-exam.test.ts` assertions green).
  - Support `solutionsOnDemand?: boolean` on `PracticeExamPage`: when true and no solutions exist yet, render a localized subtle note (ca/es/en, hidden in print) telling the student solutions are available on demand and reloading preserves their timer and progress.
- [x] Update `src/tools/save-practice-exam.ts`:
  - Accept concise Markdown (`body`, `solution`) OR backwards-compatible HTML (`html`, `solution_html`) on each question (at least one of `body` or `html` required).
  - Accept top-level `source_exam_ids?: string[]` with per-question `source_indices?: number[]` (1-based) alongside per-question `source_exam_ids?: string[]` (trimmed, case-insensitive UUID match).
  - Normalize `language` aliases (`cat`/`català`/`catalan` → `ca`, `spa`/`castellà`/`español`/`spanish` → `es`, `eng`/`english` → `en`).
  - Expand `~` in `directory` while keeping all existing `test/save-practice-exam.test.ts` assertions passing.
  - Accept optional `solutions_on_demand?: boolean` (defaults to `true` when no question includes a solution).
  - Register the saved exam in `practiceExams.registry` (when present) and return `exam_handle`, `solutions_included`, and `warnings?` alongside `{ path, url, opened }`.
- [x] Create `src/tools/add-practice-exam-solutions.ts` (`registerAddPracticeExamSolutions`):
  - Input: `{ exam_handle: string, solutions: Array<{ question_number: number, solution?: string, solution_html?: string }>, open?: boolean }`.
  - Validates `exam_handle` against `practiceExams.registry`, renders Markdown or HTML solutions, merges into the stored `PracticeExamPage`, atomically rewrites the `.html` file on disk (write temp + rename), optionally opens if `open: true`, and returns `{ path, url, updated_questions, total_questions, opened, message }`.
- [x] Reduce `SETTLE_MS` in `src/open-file.ts` from `1500` to `300` ms.
- [x] Add tests in `test/practice-exam-markdown.test.ts` and `test/on-demand-solutions.test.ts`, append a decision-log entry to `docs/decision-log.md`, and run `npm run typecheck && npm test`.

## Comments

- Implemented on `fast-exams/04-markdown-and-on-demand-solutions` with zero new runtime dependencies.
- `src/app.ts` and `src/tools/index.ts` are intentionally left untouched for ticket `06` to wire `PracticeExamRegistry` and `registerAddPracticeExamSolutions`, keeping Wave 1 branches disjoint.
- `.cz-cite` links carry static `target="_blank" rel="noopener"` and `PAGE_JS` upgrades `.cz-sources a` to open in new tabs, keeping all existing `test/save-practice-exam.test.ts` assertions green unmodified.
- Verified with `npm run typecheck && npm run build && npm test`.

