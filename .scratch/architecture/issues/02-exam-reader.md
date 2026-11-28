# 02: Exam content behind ExamReader

**Status:** ready-for-agent
**Blocked by:** none

**Problem:** content access is spread around `ExamReader` instead of behind it. `get_exam` must call `store.getExamKind(id)!` after `reader.read()` (a hidden order), and lists cached PDFs from the store. `exams/sync.ts` checks the cache through `Store` and takes the concrete `Session`. `reader.ts` downloads PDFs in two places. `ToolContext.upcommons` is unused by tools (verify). ADR 0001 expects content access to be swappable.

- [ ] Reading an Exam returns its merged kind too, so no tool reads it afterwards.
- [ ] Listing downloaded Exams and syncing a Subject go through the reader (or a module beside it that uses only its interface), with one cache check, one PDF download path and one place that turns errors into `ExamReadError`.
- [ ] The content modules depend on narrow interfaces for the cache, UPCommons and the session, not on the concrete `Store` and `Session`, where that really narrows them. No interface with a single implementation and no second user in sight, beyond what ADR 0001 asks.
- [ ] `ToolContext` exposes only what tools use.
- [ ] Request counts, order and throttling stay the same (2 requests per Exam, PDFs on first read, shared in-flight downloads), and so do the restricted-Exam and expired-session behaviours.

## Comments
