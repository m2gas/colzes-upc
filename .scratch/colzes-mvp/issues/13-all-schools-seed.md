# 13: Seed with every UPC School

**What to build:** A student from any UPC School can use Colzes. The shipped seed covers the whole UPCommons Exams community (UUID `760da645-0fb8-4837-b010-47aff4d724ca`, about 40.9k Exams), not only ETSEIB. Every tool, the startup top-up and `sync_subject` then work for FIB, ETSETB, EEBE and the rest with no setup. It stays metadata only (CC0); Exam content is still downloaded only on the student's machine with their own session (ADR 0001).

**Blocked by:** 11, 12

**Status:** done

- [x] `config/scope.json` covers every School. Decide between the community root and one scope per sub-community, and record it. Check that the top-up still reads one stream newest-first per scope.
- [x] Real seed harvested from live UPCommons with the client unchanged (throttled, metadata only, page size 100). Stop and report on a partial failure; never loop retries.
- [x] Counts sanity-checked and reported: Exams (≈40.9k, 0 duplicates), Subjects, Degree Plans, Schools, kinds (title-only unknown share), languages, open vs restricted, and Exams per School.
- [x] Size: seed size raw and gzipped, npm tarball size. Decide whether to compress the shipped seed (e.g. `.sql.gz` read with `node:zlib`) and record it.
- [x] First start: time to load the seed into a fresh data dir. Report it; if it's more than a few seconds, make loading faster or show progress, and keep the MCP handshake responsive.
- [x] Query speed on the full index: `find_subjects` (all tiers, including fuzzy), `list_degree_plans`, `list_exams`, `search_exams`. Report timings; fix anything over about 50 ms.
- [x] Existing installs with an ETSEIB-only store get the new scopes. Decide how (e.g. a seed version that triggers a metadata rebuild, keeping cached text and text-derived kinds), record it, and test it.
- [x] README, manual and Glossary/ADR wording that says "ETSEIB" updated, with the new numbers.

## Comments

Done on `ticket/13-all-schools-seed`. Nothing pushed.

**Scope.** `config/scope.json` is the Exàmens community root (`760da645-0fb8-4837-b010-47aff4d724ca`), one scope, rather than one per School's sub-community. UPCommons' discover scope includes sub-communities, so a School added later is picked up by the next rebuild and by the top-up with no config change. The top-up still reads one stream per scope, newest first (`dc.date.accessioned,DESC`), now just one for the whole community. Tested in `test/all-schools.test.ts`.

**Harvest (2026-11-28, 15:58:21 → 16:28:52).** `node dist/cli.js build-seed --config <scratch>/scope.json --out <scratch>/seed.sql`, with the client unchanged (one request in flight, 500 ms gap, `colzes/0.0.0 (unofficial …)` user-agent, page size 100). Metadata only, no bitstreams. **410 discover requests in 30 min 31 s** (about 4.5 s per page, faster than ticket 11's 7 s), with no failures, no retries and exit 0. It used 52 s of CPU and a 391 MB peak RSS. One change to the builder, not the client: it now sorts `dc.date.accessioned,ASC`. An Exam added during the 30 minutes then lands on the last page instead of shifting every page after it. The summary also reports `reportedTotal` (UPCommons' `totalElements`) to cross-check the count. The seed went to a scratch path and replaced `seed/` only after the checks below.

**Counts in `seed/seed.sql`:**
- Exams: **40,904**, equal to UPCommons' reported total. 0 duplicates (by id and by handle). 58 have no parseable Subject.
- Subjects: **3,459**. 504 names are shared by several codes.
- Degree Plans: **303**. Schools: **22**. Exams with no Degree Plan: 20. With no School: 19.
- Kinds (title only): unknown **22,223 (54.3%)**, partial 9,957 (24.3%), final 7,375 (18.0%), quiz 934 (2.3%), resit 415 (1.0%). Exams tagged ETSEIB: 5,770 of 7,500 unknown (76.9%).
- Access: 262 open, 40,642 restricted. Languages (tags): spa 19,653, cat 18,026, eng 3,294, deu 3. No language: 26. Includes solutions: 393. No year: 185. Years 1969–2029 (the upstream 2029 typo from ticket 11 is still there). Newest accessioned: 2026-11-27T12:57:30Z.
- Exams per School (an Exam can have several), with the title-unknown share:

| Exams | unknown | School |
| ---: | ---: | --- |
| 10,312 | 58% | Escola Superior d'Enginyeries Industrial, Aeroespacial i Audiovisual de Terrassa |
| 8,982 | 27% | Facultat d'Informàtica de Barcelona |
| 7,500 | 77% | Escola Tècnica Superior d'Enginyeria Industrial de Barcelona |
| 4,918 | 58% | Universitat Politècnica de Catalunya. Facultat de Matemàtiques i Estadística |
| 3,850 | 37% | Escola Politècnica Superior d'Enginyeria de Vilanova i la Geltrú |
| 3,242 | 16% | Escola Tècnica Superior d'Enginyeria de Telecomunicació de Barcelona |
| 2,173 | 92% | Escola Politècnica Superior d'Edificació de Barcelona |
| 1,109 | 47% | Escola d'Enginyeria de Barcelona Est |
| 1,026 | 84% | Escola Politècnica Superior d'Enginyeria de Manresa |
| 840 | 22% | Escola d'Enginyeria de Telecomunicació i Aeroespacial de Castelldefels |
| 744 | 54% | Facultat de Nàutica de Barcelona |
| 459 | 14% | Escola Tècnica Superior d'Enginyeria de Camins, Canals i Ports de Barcelona |
| 447 | 90% | Escola Tècnica Superior d'Arquitectura de Barcelona |
| 236 | 65% | Escola Superior d'Agricultura de Barcelona |
| 179 | 3% | Facultat d'Òptica i Optometria de Terrassa |
| 47 | 43% | Escola Tècnica Superior d'Enginyers de Camins, Canals i Ports de Barcelona |
| 45 | 7% | Escola d'Enginyeria Agroalimentària i de Biosistemes de Barcelona |
| 15 | 100% | Escola Universitària d'Enginyeria Tècnica Industrial d'Igualada |
| 2, 1, 1, 1 | | Fundació Politècnica de Catalunya. CITM; EU d'Òptica i Optometria de Terrassa; ETS d'Arquitectura del Vallès; EPS de Castelldefels |

**Size.** As harvested (one statement per row): 40.37 MB, 4.47 MB gzipped. As committed (multi-row INSERTs, one row per line): **25.56 MB, 5.91 MB gzipped**. npm tarball: **5.9 MB, 25.8 MB unpacked** (ETSEIB: 825 kB / 8.1 MB). Store on disk after the load: 66 MB (with the two new indexes; 50.7 MB without). Decision: **not compressed**. It's under ticket 11's ~50 MB threshold, the tarball is gzipped already, so a `.gz` would barely change the download, and git keeps a readable per-row diff. Revisit if the raw seed nears 50 MB or install size becomes a complaint.

**First start** (built `dist/cli.js` over stdio, fresh temp data dir, UPCommons pointed at a dead local port, `initialize` sent at once). Before: `initialize` answered after **4.5 s** (the seed load blocks the handshake once). After batching the seed into multi-row INSERTs: **2.7–2.9 s** over 3 runs, with `loadSeed` itself at about 1.9–2.1 s. Later starts: **0.69 s**. `find_subjects` answered about 0.1 s after `initialize`. Executing the single-row SQL alone took 2.66 s against 1.11 s batched. The server also logs "First start: loading the Exam index … (a few seconds)…" before loading. The handshake waits for it once, which is well inside MCP clients' timeouts. Deferring the load past `initialize` would need every tool to wait on readiness, so it wasn't done.

**Upgrade** (store from the committed ETSEIB seed in a temp dir, then a start with the new seed): `initialize` answered after **2.8 s**, once. The next start took 0.72 s. 

**Query speed** (Store in process, median of 15 after one warm-up, on a machine with load ~1.5–2; before → after this ticket's changes):
- `find_subjects`, no filters: 11–28 ms for every tier ("240016" 13, "física i" 18–19, "fisica" 28, "càlcul" 26, "programació" 25, "fisca" 11, "sistmes elctrics" 20–23, "zzzz" 12–14). Not changed.
- `find_subjects "fisica i"` with school ETSEIB and degree_plan GETI: 260 → **45–52 ms**. `"fisca"` with school FIB: 216 → **30–31 ms**.
- `list_degree_plans`: 63 → **12 ms**. With school ETSEIB: 67 → **25 ms**. With school "informàtica": 75 → **29–30 ms**.
- `list_exams`: largest Subject (270004, 316 Exams) 7 ms. 240016 with kind final: 0.6 ms. Not changed.
- `search_exams`: "examen final" 90 → **55–57 ms**, "parcial" 111 → **70–72 ms**, "control" 31 → 19–21, "fisica" 21 → 16–17, "reavaluació" 9–10, "final" in 240016 25 ms. The two left over 50 ms are single very common words matching 7–10k Exams. The remaining cost is FTS5 ranking every match, which `total_matches` and `kind_counts` need. Not capped.
- What changed: `matchName` memoises answers per (query, name). There are hundreds of names but SQL asks tens of thousands of times. The School and Degree Plan filters are resolved to their matching names once and filtered with `IN (json_each)`, starting from new indexes on `exam_schools(school, exam_id)` and `exam_degree_plans(degree_plan, exam_id)`, instead of calling into JS for every tagged row of every Subject. `list_degree_plans` uses `COUNT(*)` and a separate statement when filtered. `search_exams` ranks every match with only its kind, then reads full rows for the 50 it returns.
- **`Store.findSubjects` was touched beyond the matcher** (ticket 14 works there too). Only the two filter predicates in its candidate SQL and the line passing their arguments changed. A memo inside the matcher alone left them at about 200 ms, because SQLite still called into JS once per row. Merge note for ticket 14: the `colzes_match(...)` predicates there are now `s.code IN (… json_each(?1))` with `namesMatching(...)` arguments.

**Existing installs.** On start, if the store is seeded and the seed file's `-- scope-ids:` header names different scopes from the store's, Colzes rebuilds every metadata table from the seed in one transaction (`Store.replaceSeed`, sharing `resetMetadata` with the `SCHEMA_VERSION` path). `exam_contents`, `exam_text_kinds` and the PDFs stay. `SCHEMA_VERSION` stays 3, and the indexes are `IF NOT EXISTS` and also created on open. Tests: an ETSEIB-only store with a downloaded restricted Exam whose kind came from its text is upgraded. It then lists a non-ETSEIB Subject, keeps `cached: true`, `kind_source: "text"` and a text search hit, makes 0 content requests, and tops up in the new scope. A later start with the same seed doesn't rebuild. Both upgrade tests fail with the check disabled. The upgrade is reachable at the MCP boundary (two seeds from one stub), so it needed no `support/` helper.

**For the maintainer's real data dir (`~/.local/share/colzes`, not touched here):** on the next start of a build from this branch, the server logs "The seed covers other UPCommons scopes than this index; rebuilding it…". It rebuilds the index for every School (about 3 s, once) and keeps the 102 downloaded Exams of 240EI011 and 240171, their text and their text-derived kinds. `kind-report` should then say `Indexed Exams: 40904. Kind from the title: 18681; from downloaded text: 41; unknown: 22182 (54.2%).` Exams the top-up had added since the old seed are rebuilt from the new seed, and the top-up then fetches anything newer than 2026-11-27T12:57:30Z.

**Found, not fixed:** with every School, `find_subjects "fisca"` returns 5 `words` matches (`GESTIÓ FISCAL…`), so the fuzzy tier (only when fewer than 5 strict matches) never offers FÍSICA. On the ETSEIB seed it gave 10 fuzzy FÍSICA. It's recorded as known issue 9 in the manual. It should be decided together with ticket 14's "only fuzzy results" trigger.

**Docs:** README (coverage, per-School counts, kind numbers, upgrade note, rebuild time), user manual (F1–F7, F15, F16 re-measured on the new seed with the built server and no UPCommons traffic; known issue 9), Glossary (School examples), ADR 0001 (restricted share), `list_exams` description and the `practice_exam` prompt ("about half (54%; 77% at ETSEIB)"), `test/README.md` and the fixtures README.

**Checks:** `npm run typecheck` clean. `npm test`: 19 files, 187 tests passed.
