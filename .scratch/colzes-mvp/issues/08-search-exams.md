# 08: `search_exams`

**What to build:** An agent can find Exams covering a topic. `search_exams(query, …filters)` runs full-text search over Exam titles and cached text, returning matching Exams with a snippet, and accepts the same filters as `list_exams` plus an optional Subject. Search is plain keyword search; the agent handles Catalan/Spanish/English variants by issuing several queries.

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] Full-text search (SQLite FTS5) over titles and cached text, accent-insensitive.
- [ ] Results include a snippet and the same fields as `list_exams`.
- [ ] Filters: subject_code, year range, kind, language.
- [ ] Tool description tells the agent only cached Exams are searched by content, and to try each language.
