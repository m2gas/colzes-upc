# 02: ExamReader fast auth pre-check, PDF fallback hygiene, Exam text cleaner & prefetch

**Status:** resolved
**Blocked by:** none

**Problem:** `ExamReader.read()` does not pre-check `session.status().logged_in` before hitting UPCommons, wasting 8–12 s on 3–5 sequential 401 requests when logged out. It downloads 0-byte `TEXT` bitstreams, downloads multi-MB PDFs solely when `sizeBytes === undefined`, re-lists files on `readPdf()`, eagerly imports `unpdf` at startup, and returns raw uncleaned text (in real cache: 100% of `extracted` PDFs are 835-char cover-only scans, 53.6% have repeated headers up to 49.5%, and 13.6% are 27k–42k-char multi-permutation bundles).

## Acceptance Criteria

- [x] Add `src/exams/text-clean.ts` exporting:
  - `isCoverOnlyText(text: string): boolean`: detects empty text and UPCommons copyright cover-sheet-only extractions (UPC / UPCommons / Tots els drets reservats / Descarregat per boilerplate leaving <80 real chars).
  - `cleanExamText(text: string, options?: { language?: string; maxChars?: number }): { text: string; truncated: boolean; is_scanned: boolean }`: strips UPCommons cover block, normalizes line endings/whitespace, strips dot-leaders/blank underscores/page numbers, removes repeated page headers/footers (lines ≥12 chars repeating ≥3×, keeping first), trims extra permutation/bilingual duplicates when detected, and soft-caps at `maxChars` (default `14000`, `0` = unlimited). Never mutates SQLite's stored raw text.
- [x] In `src/exams/reader.ts`:
  - Fail fast locally in `read()` and `readPdf()` when an uncached Exam has `access === "restricted"` and `!this.session.status().logged_in` (0 HTTP calls, throws `ExamReadError("needs_session", ...)`). Active-but-revoked tokens still hit UPCommons and trigger `session.rejected()`.
  - Skip downloading 0-byte `TEXT` files (`sizeBytes === 0`); relax `.txt` match (exact `${pdfName}.txt`, case-insensitive, stem `.txt`, or largest `.txt`); never download the PDF solely because `pdfFile.sizeBytes === undefined` (use `pdfFile.sizeBytes ?? 0` when TEXT succeeded).
  - Cache `pdfBitstreamId` per Exam in memory on `ExamReader` so `readPdf()` avoids a redundant `listFiles()` call (update `test/get-exam.test.ts:121` to expect `[bundles, text, pdf]`).
  - Add `prefetchTexts(examIds: string[], signal?: AbortSignal): void` (fire-and-forget, TEXT-only — skips PDF fallback, skips restricted when logged out, deduplicates via `inFlight`, catches/ignores all errors, enforces 10-min per-exam cooldown).
- [x] Lazy-import `unpdf` inside `extractPdfText()` in `src/exams/pdf-text.ts`.
- [x] Add tests in `test/exam-text-clean.test.ts` covering cover-only scan detection, repeated header stripping, permutation trimming, truncation, fast local auth pre-check, 0-byte TEXT skip, cached `pdfBitstreamId`, and TEXT-only prefetch.
- [x] Append a decision-log entry to `docs/decision-log.md` and run `npm run typecheck && npm test`.

## Comments

- Implemented pure `isCoverOnlyText` and `cleanExamText` in `src/exams/text-clean.ts` (including clause-level cover stripping for single-line `unpdf` cover extractions and Solutions-safe bilingual duplicate trimming) while keeping SQLite raw text untouched.
- Updated `src/exams/reader.ts` with local auth pre-check in `read()`/`readPdf()`, 0-byte TEXT skip + relaxed `.txt` matching, `pdfFile.sizeBytes ?? 0` (no PDF fetch for missing size), in-memory `pdfBitstreamIds` cache, and TEXT-only fire-and-forget `prefetchTexts()` sharing `inFlight` with 10-min cooldown.
- Lazy-imported `unpdf` in `src/exams/pdf-text.ts`, updated `test/get-exam.test.ts:121`, and added 20 tests in `test/exam-text-clean.test.ts`.
- Verified with `npm run typecheck && npm run build && npm test`.
