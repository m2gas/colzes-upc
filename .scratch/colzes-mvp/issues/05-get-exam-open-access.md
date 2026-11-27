# 05: `get_exam` for open-access Exams

**What to build:** An agent can read an Exam. `get_exam(exam_id)` downloads it on first request and caches it on the student's machine; later reads make no HTTP call. Text comes from UPCommons' own TEXT bundle when present, otherwise from extracting the PDF ourselves. The PDF itself is exposed as an MCP resource so the agent can view diagrams and formulas. This ticket covers open-access Exams only (no session needed); restricted Exams come in 06.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] `get_exam` returns the Exam's text and the resource URI of its PDF.
- [ ] TEXT bundle used first; own PDF text extraction as fallback.
- [ ] PDFs stored as files in the per-user data directory; text cached in the store.
- [ ] A second `get_exam` of the same Exam makes no HTTP request (asserted against the stub).
- [ ] The PDF is readable as an MCP resource.
- [ ] Stub fixtures include a sample PDF with and without a TEXT bundle.
