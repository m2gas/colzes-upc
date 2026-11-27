# 09: `sync_subject`

**What to build:** A student can prepare offline. `sync_subject(subject_code)` downloads and caches every Exam of one Subject (throttled), skipping ones already cached, and reports how many were downloaded, skipped and failed. Restricted Exams need a session; without one it syncs open-access Exams and says why the rest were skipped.

**Blocked by:** 06

**Status:** ready-for-agent

- [ ] Downloads all Exams of the Subject respecting the throttle; already-cached ones skipped.
- [ ] Returns counts of downloaded / skipped / failed with reasons.
- [ ] Without a session, restricted Exams are reported as needing login.
