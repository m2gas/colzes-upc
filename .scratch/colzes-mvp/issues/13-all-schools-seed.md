# 13: Seed with every UPC School

**What to build:** A student from any UPC School can use Colzes. The shipped seed covers the whole UPCommons Exams community (UUID `760da645-0fb8-4837-b010-47aff4d724ca`, about 40.9k Exams), not only ETSEIB. Every tool, the startup top-up and `sync_subject` then work for FIB, ETSETB, EEBE and the rest with no setup. It stays metadata only (CC0); Exam content is still downloaded only on the student's machine with their own session (ADR 0001).

**Blocked by:** 11, 12

**Status:** ready-for-agent

- [ ] `config/scope.json` covers every School. Decide between the community root and one scope per sub-community, and record it. Check that the top-up still reads one stream newest-first per scope.
- [ ] Real seed harvested from live UPCommons with the client unchanged (throttled, metadata only, page size 100). Stop and report on a partial failure; never loop retries.
- [ ] Counts sanity-checked and reported: Exams (≈40.9k, 0 duplicates), Subjects, Degree Plans, Schools, kinds (title-only unknown share), languages, open vs restricted, and Exams per School.
- [ ] Size: seed size raw and gzipped, npm tarball size. Decide whether to compress the shipped seed (e.g. `.sql.gz` read with `node:zlib`) and record it.
- [ ] First start: time to load the seed into a fresh data dir. Report it; if it's more than a few seconds, make loading faster or show progress, and keep the MCP handshake responsive.
- [ ] Query speed on the full index: `find_subjects` (all tiers, including fuzzy), `list_degree_plans`, `list_exams`, `search_exams`. Report timings; fix anything over about 50 ms.
- [ ] Existing installs with an ETSEIB-only store get the new scopes. Decide how (e.g. a seed version that triggers a metadata rebuild, keeping cached text and text-derived kinds), record it, and test it.
- [ ] README, manual and Glossary/ADR wording that says "ETSEIB" updated, with the new numbers.
