# 01: Tracer bullet: seed → `find_subjects`

**What to build:** The thinnest end-to-end path through Colzes. A maintainer runs the seed builder against UPCommons' public API (the stub in tests), producing a SQL seed of ETSEIB Exam metadata. The local stdio MCP server loads that seed into its SQLite store on first run, and an agent calling `find_subjects` by Subject name or code gets back matching Subjects with their code, name, Degree Plans, Schools and Exam count. This ticket also establishes the project skeleton (TypeScript package `colzes` on the official MCP SDK), the throttled UPCommons client, and the test harness every later ticket uses: an in-memory MCP client driving the real server, plus an HTTP stub of UPCommons serving recorded ETSEIB fixtures. See the spec (`.scratch/colzes-mvp/spec.md`), `GLOSSARY.md` and `docs/adr/`.

**Blocked by:** None (can start immediately).

**Status:** done

- [x] The package builds and the server starts over stdio.
- [x] A UPCommons stub serves recorded fixtures of real public ETSEIB metadata (discover/search results and item metadata), including messy titles and Exams tagged with several Degree Plans and Schools.
- [x] The seed builder harvests the configured School scope (configuration, not hardcoded), splits "NAME - CODE" into Subject name and code, dedupes Exams appearing in several collections, and writes a SQL text seed.
- [x] The server loads the seed into a SQLite store in the per-user data directory on first run.
- [x] `find_subjects(query)` matches by Subject name and by official code; each result has code, name, Degree Plans, Schools and Exam count.
- [x] The UPCommons client throttles to about 2 requests/second, sends a descriptive user-agent, and backs off on errors.
- [x] Tests go through the MCP boundary only (in-memory client + stub); no test touches internals or the schema.

## Comments

Done on `ticket/01-tracer-bullet`. Notes for 02–05:
- Tests: `test/README.md` (harness, stub, how to extend). Fixtures and how they were picked: `test/fixtures/upcommons/README.md`.
- New tool: one file in `src/tools/` exporting a `RegisterTool`, plus one line in `src/tools/index.ts`. Return `structured({...})` and declare an `outputSchema`.
- Store: `src/store/store.ts` owns the schema (`schema.ts`). Add a method per question a tool asks. Bump `SCHEMA_VERSION` when metadata tables change (the store rebuilds them from the seed). Mapping an `ExamRecord` to rows happens only in `store/rows.ts`, shared by the seed renderer and future inserts.
- UPCommons: add calls as methods on `UpcommonsClient` (`src/upcommons/client.ts`). They inherit throttling, the user-agent and backoff.
- Name matching goes through `foldForSearch` (`src/store/search-text.ts`). Ticket 02 adds accent folding there.
