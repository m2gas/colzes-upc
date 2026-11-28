# 14: Live lookup for Subjects missing from the index

**What to build:** When `find_subjects` finds nothing (or only fuzzy guesses) in the local index, Colzes asks UPCommons' public discover API for the query, adds the matching Exams' metadata to the index, and returns them. This covers Exams accessioned after the seed was built, collections outside the seed's scopes, and a seed that is out of date, with no seed rebuild. It's metadata only (CC0) and makes no content downloads.

**Blocked by:** 01, 02, 04

**Status:** done

- [x] Trigger: local tiers return no results, or only `fuzzy` ones. Never trigger on a strong local match, so normal searches stay offline.
- [x] Query: discover search over the Exams community (not just the seed scopes) for the query. Parse the results with the same `toExamRecord` path as the seed and top-up. Only add Exams whose Subject actually matches the query under the local tiers, so a broad full-text hit doesn't pollute the index.
- [x] Insert in one transaction through the store's normal path, so the FTS index, `kind_counts` and title kinds stay consistent. The new rows survive restarts, and a later seed rebuild doesn't duplicate them.
- [x] Results from the lookup are marked `match: "live"` (or `source: "live"`), and the tool description explains it.
- [x] Polite: through the throttled client, a small page budget per lookup (e.g. at most 2 pages), a short timeout, and no repeat lookup for the same folded query within a cooldown.
- [x] Failure-safe: offline or a failing UPCommons gives the local result plus a note, never an error.
- [x] Tests at the MCP boundary with the stub. Its `discover` route needs a query filter. Cover: no local match → live hit added and listed by `list_exams` afterwards, strong local match → zero `discover` requests, offline → graceful note, cooldown.
- [x] README and manual (F4) updated; decision-log section.

## Comments

Done on `ticket/14-live-subject-lookup`. Notes for later tickets:

- **Live API findings (2026-11-28, 8 throttled probe requests plus a 3-request end-to-end run, Colzes' user-agent, Exams community `760da645-…`):**
  - Plain full text, `query=Programació 1`, is OR-like and relevance-ranked: 1,306 Exams, and the first 20 are about other "programació" Subjects. Not usable as is.
  - A phrase on the course field, `query=dc.audience.course:"programacio 1"`, matches a run of whole words in "NAME - CODE", ignoring case and accents: exactly the 60 Exams of `ALGORÍSMIA I PROGRAMACIÓ 1 - 270204` (FIB).
  - A code works both as `dc.audience.course:"270204"` and as a bare `270204`: the same 60.
  - Solr doesn't equate "1" and "I". `… OR …` works, so Colzes asks for both spellings: `"programacio i" OR "programacio 1"` gives 451 Exams, the real matches (340371, 28002, 270204) first by relevance, and noise like `PROGRAMACIÓ I ESTRUCTURES DE DADES` ("i" = "and") on later pages.
  - The middle dot needs nothing: `"intel·ligencia artificial"` matched both `INTEL·LIGÈNCIA` and `INTEL.LIGÈNCIA` names (176 Exams).
  - A `query=` request takes 1–3 s (up to 5 s); the end-to-end lookup (2 requests plus the throttle) took about 7 s.
- **How it works:** `src/live-lookup.ts` (`LiveLookup`), called from `find_subjects` only when the local results are empty or all `fuzzy`. Request 1: the course phrase(s), 100 per page, over the whole Exams community. Only Exams whose Subject passes `strictMatch` (the local tiers, no fuzzy) are kept. If there were more hits than one page, request 2 asks for those Subjects' codes (`dc.audience.course:"<code>" OR …`, at most 5), so each added Subject gets its other Exams too. Nothing else: never a content request. 15 s timeout (an `AbortSignal` the client now honours, retries included), a 15-minute cooldown per folded query (1 minute after a failure), and concurrent identical lookups share one request.
- **Index:** through `Store.addExams(records, { live: true })`, the same path and transaction as the top-up, so FTS, `kind_counts` and title kinds stay consistent. Exams added this way are listed in a new non-metadata table, `live_exams`, which the top-up watermark ignores: otherwise a FIB Exam newer than the seed's newest would make the next top-up skip ETSEIB Exams accessioned in between (there's a test for it). `loadSeed` drops markers for Exams the new seed covers, and the top-up drops a marker when it finds that Exam in the seed's scope. No `SCHEMA_VERSION` bump (ticket 13 is touching migration).
- **Output:** `match: "live"` (added to the schema's enum, after `fuzzy`), plus an optional top-level `note` when UPCommons was asked: added, nothing found, or couldn't reach it. A lookup on cooldown adds no note.
- **For ticket 13:** with an all-Schools seed the lookup becomes a fallback for Exams newer than the seed and the top-up. Live markers for Exams the new seed contains are removed when it's loaded. FIB titles say "Examen Recuperació", which the title parser doesn't treat as a Resit yet (the fixture's resit came out `unknown`); worth adding when other Schools are seeded.
- **Tests:** `test/live-subject-lookup.test.ts` (13 tests). The stub's `discover` route now filters by `query` (only the forms Colzes sends; anything else is 400), treats the Exams community as holding every Exam, and has `delayNext`. New fixture `outside-seed.json` (6 real FIB/EPSEVG/ETSETB Exams). Four older tests asserted "not in the index" through `find_subjects`, which now looks the Subject up live; they use `list_exams` / `status` instead. Mutation checks: dropping the watermark exclusion or the strict-match filter each fails a test.
