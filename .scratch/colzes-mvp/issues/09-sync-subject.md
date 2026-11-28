# 09: `sync_subject`

**What to build:** A student can prepare offline. `sync_subject(subject_code)` downloads and caches every Exam of one Subject (throttled), skipping ones already cached, and reports how many were downloaded, skipped and failed. Restricted Exams need a session; without one it syncs open-access Exams and says why the rest were skipped.

**Blocked by:** 06

**Status:** done

- [x] Downloads all Exams of the Subject respecting the throttle; already-cached ones skipped.
- [x] Returns counts of downloaded / skipped / failed with reasons.
- [x] Without a session, restricted Exams are reported as needing login.

## Comments

Done on `ticket/09-sync-subject`. Notes for later tickets:

- **Shape:** `sync_subject(subject_code)` → `{ subject, downloaded, skipped, failed, skipped_needing_login, login_message, exams[] }`. Each entry of `exams` (newest first, every Exam of the Subject) has `outcome` (`downloaded` | `skipped` | `failed`) and `reason` (`already_cached` | `needs_login` | `no_pdf` | `upcommons`, null when downloaded) plus a `message`. `login_message` is `Session.loginInstruction()` once, set only when something was skipped for lack of a session. An unknown code is an `isError` result pointing at `find_subjects`.
- **Logic** lives in `src/exams/sync.ts` (`syncSubject`); the tool in `src/tools/sync-subject.ts` only wires it to MCP (progress, cancellation, errors).
- **One `ExamReader` for every tool:** it is now built in `createColzes` and passed as `ctx.reader` (`ToolContext`), as ticket 05 suggested, so `get_exam`, the PDF resource and `sync_subject` share download-once and the in-flight dedupe. Anything new that reads Exam content should use `ctx.reader`, not a new `ExamReader`.
- **Sequential, through the throttled client:** one Exam after another, no parallelism; the client's ~2 req/s throttle is the only pacing. A Subject with N uncached Exams costs about 3–5 content requests each.
- **Sessions:** with no usable session (`session.status().logged_in` false), restricted Exams are skipped up front with no request. A restricted read that still gets a 401 (session revoked mid-sync, or metadata saying "open" for a restricted file) becomes `needs_login`, not a failure; the session then counts as rejected, so the remaining restricted Exams are skipped without requests.
- **Cache check per Exam** (`store.getExamContent`) right before reading it, not from the start-of-sync listing, so a `get_exam` running meanwhile isn't counted as a download.
- **Failures don't stop the sync.** Each failure keeps the reader's message; syncing again retries them (already-cached ones are skipped).
- **Progress:** when the client sends a `progressToken`, one `notifications/progress` per Exam (`progress` = Exams done, `total` = the Subject's Exams). Clients that reset their timeout on progress (the TS SDK's `resetTimeoutOnProgress`) can then wait out a long sync. Cancellation (`extra.signal`) stops before the next Exam.
- **Searchable for free:** caching goes through `ExamReader` → `saveExamContent`, which indexes the text (ticket 08). `search_exams`' description and the `practice_exam` prompt now mention `sync_subject`.
- **Tests:** `test/sync-subject.test.ts`. `withContentForEveryExam(ids, open)` in `test/fixtures/upcommons/contents.ts` gives every FÍSICA I Exam a synthetic PDF (`FISICA_I`, `FISICA_I_OPEN`, `FISICA_I_RESTRICTED`), so a whole-Subject sync has no "no PDF" failures unless a test removes one.
