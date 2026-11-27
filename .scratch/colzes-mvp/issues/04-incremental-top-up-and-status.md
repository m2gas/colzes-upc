# 04: Incremental top-up + `status` (index part)

**What to build:** New Exams published after the package was built show up without a new release. On each start the server asks UPCommons' public API only for Exams newer than the newest one it has, and adds them. `status()` tells the agent how fresh the index is and how many Exams are indexed and cached (session fields come in 06).

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] On start, the server fetches only Exams newer than its newest record and adds them to the store.
- [ ] The top-up is throttled and failure-tolerant: if UPCommons is unreachable the server still starts with what it has.
- [ ] `status()` reports last sync time, Exams indexed, Exams cached.
- [ ] Tested via the stub serving extra "new" Exams on a second start.
