# 05: `get_exam` for open-access Exams

**What to build:** An agent can read an Exam. `get_exam(exam_id)` downloads it on first request and caches it on the student's machine; later reads make no HTTP call. Text comes from UPCommons' own TEXT bundle when present, otherwise from extracting the PDF ourselves. The PDF itself is exposed as an MCP resource so the agent can view diagrams and formulas. This ticket covers open-access Exams only (no session needed); restricted Exams come in 06.

**Blocked by:** 01

**Status:** done

- [x] `get_exam` returns the Exam's text and the resource URI of its PDF.
- [x] TEXT bundle used first; own PDF text extraction as fallback.
- [x] PDFs stored as files in the per-user data directory; text cached in the store.
- [x] A second `get_exam` of the same Exam makes no HTTP request (asserted against the stub).
- [x] The PDF is readable as an MCP resource.
- [x] Stub fixtures include a sample PDF with and without a TEXT bundle.

## Comments

Done on `ticket/05-get-exam`. Notes for 06 and 09:
- Content access: `UpcommonsClient.listBundles` / `listBitstreams` / `downloadBitstream`. Every request goes through `PoliteHttp.attempt` in `src/upcommons/client.ts`; that is the one place a session adds its auth header (ticket 06). A 401/403 surfaces as `ExamReadError` with reason `needs_session` (`src/exams/reader.ts`): replace its message with the `colzes login` instruction in 06.
- `ExamReader` (`src/exams/reader.ts`) does download-once-then-cache and TEXT-first-then-extraction. `sync_subject` (09) should reuse it; if it needs the same in-flight dedupe as `get_exam`, move the instance into `ToolContext`.
- Store: `getExam`, `getExamContent`, `saveExamContent`, `readExamPdf`, `listCachedExams`. Cached text lives in `exam_contents`, which is not a metadata table, so it survives `SCHEMA_VERSION` bumps. PDFs are files under `<data dir>/pdfs/`.
- PDF text extraction: `unpdf` 1.x (pdf.js bundled as plain JS, no native deps). 2.x needs Node ≥24.
- The PDF resource template `colzes://exams/{exam_id}/pdf` is registered in `src/tools/get-exam.ts`, next to the tool.
- The stub serves `core/items/{id}/bundles`, `core/bundles/{id}/bitstreams` and `core/bitstreams/{id}/content` from `test/fixtures/upcommons/contents.ts`.
