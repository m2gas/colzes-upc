# 04: Incremental top-up + `status` (index part)

**What to build:** New Exams published after the package was built show up without a new release. On each start the server asks UPCommons' public API only for Exams newer than the newest one it has, and adds them. `status()` tells the agent how fresh the index is and how many Exams are indexed and cached (session fields come in 06).

**Blocked by:** 01

**Status:** done

- [x] On start, the server fetches only Exams newer than its newest record and adds them to the store.
- [x] The top-up is throttled and failure-tolerant: if UPCommons is unreachable the server still starts with what it has.
- [x] `status()` reports last sync time, Exams indexed, Exams cached.
- [x] Tested via the stub serving extra "new" Exams on a second start.

## Comments

Done on `ticket/04-top-up-status`. Notes for later tickets:
- "Newer" = later `dc.date.accessioned` (set once when the item enters UPCommons). UPCommons' discover API sorts by it (its sort options are `score`, `dc.title`, `dc.date.issued`, `dc.date.accessioned`, `local.ordre`; no `lastModified`). `dc.date.issued` would miss old Exams uploaded late. The top-up pages newest-first and stops at the first Exam older than the store's newest; it adds all found Exams in one transaction, only after every scope was read.
- The seed now records its scope ids (`-- scope-ids:` header) so the top-up covers exactly what the seed covers. Seeds without it skip the top-up.
- The top-up runs in the background after start (`Colzes.topUp`), never blocking the handshake; outcome is in `status().index.top_up`. The harness waits for it by default.
- `status()` returns `{ index: {...} }`; ticket 06 adds a sibling `session` object.
- `exams_cached` is `Store.countCachedExams()`, which returns 0 until ticket 05's cache lands: wire it there when merging.
