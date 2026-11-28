# 11: Real ETSEIB seed + release

**What to build:** Colzes is installable and useful for real. The seed builder runs against live UPCommons (throttled) to produce the real ETSEIB seed, which is committed and shipped. The package runs via `npx colzes`, and the README explains setup for common MCP clients, `colzes login`, and states clearly that Colzes is unofficial, not affiliated with UPC, never handles passwords, and keeps restricted Exams only on the student's machine.

**Blocked by:** 03, 04

**Status:** ready-for-human

- [x] Real ETSEIB seed built from the public API and committed; counts sanity-checked (~7,698 Exams).
- [x] `npx colzes` starts the server; `npx colzes login` runs the CLI.
- [x] README: install, MCP config examples, login, unofficial disclaimer, data/privacy notes.

## Comments

Done on `ticket/11-seed-release`, except publishing, which is the maintainer's call (hence `ready-for-human`). `npm publish` was not run and nothing was pushed.

**Harvest (2026-11-28):** `colzes build-seed` against live UPCommons with the client unchanged (one request in flight, 500 ms gap, `colzes/0.0.0 (unofficial …)` user-agent). It made 77 discover requests of 100 Exams each, with no retries or failures, in 9 min 56 s (UPCommons takes about 7 s per page). Metadata only: no PDFs or bitstreams. Before the harvest, one probe asked for `size=200`. It returned 100 items while reporting `size: 200` and `totalPages: 39`, so 100 really is the cap, and asking for more would silently skip half the Exams. `PAGE_SIZE` stays 100.

**Counts in `seed/seed.sql`:**
- Exams: **7,698** (matches the spec), 0 duplicates; 4 open access, 7,694 restricted (matches ADR 0001).
- Subjects: **629**; 3 Exams have no parseable Subject.
- Degree Plans: **79**. Schools tagged: **10** (ETSEIB Exams are also tagged with other Schools).
- Kinds: unknown 5,778 (75.1%), partial 868 (11.3%), final 839 (10.9%), resit 121 (1.6%), quiz 92 (1.2%). That is well above the spec's "about half" unknown, but it isn't a parser gap. About 4,650 unknown titles give only the term, like "QUÍMICA II (2n quadrimestre)", and about 1,000 more read "Examen 1r quadrim." with no kind. I found no unknown title containing parcial/final/reavaluació/quiz. The README states the real share. Possible follow-up: treat "Examen qüestionari" as a Quiz? A handful of titles, and it's not in the Glossary, so it's left alone.
- Languages (tags): cat 4,250, spa 2,931, eng 527. Includes solutions: 21. Year missing on 37 Exams. One Exam has `dc.date.issued` 2029-10-29 ("CÀLCUL II (Examen parcial 1r quadrimestre)"), an upstream typo kept as is.

**Size:** 7.96 MB of SQL, 0.80 MB gzipped. Kept uncompressed (see the decision log). The npm tarball is 825 kB, 8.1 MB unpacked.

**`npx colzes`:** `npm pack` and an install from the tarball in an empty temp dir worked. `npx colzes` connected over stdio (about 3 s on first start, including the seed load; about 2 s after that). It listed all 7 tools and `practice_exam`. `find_subjects("física i")` and `find_subjects("240016")` returned the real Subjects (240016 FÍSICA I, 25 Exams), and the live top-up succeeded with 0 new Exams. `npx colzes login` reaches `main()`'s dispatch. On this branch it answers "Unknown command", because the `login`/`logout` branches come with ticket 07 (`ticket/07-login` adds two lines there). `main.ts` was left untouched to avoid a conflict.

**For the maintainer before publishing:** merge 07 first (the README already documents `colzes login`/`logout` and `COLZES_BROWSER` as 07 implements them). Bump `version` (still 0.0.0, which also feeds `USER_AGENT`). Optionally rebuild the seed right before release; the top-up covers anything newer anyway. Then run `npm publish`; `prepublishOnly` runs typecheck and tests, and `prepare` does a clean build.
