# 01: Tracer bullet: seed → `find_subjects`

**What to build:** The thinnest end-to-end path through Colzes. A maintainer runs the seed builder against UPCommons' public API (the stub in tests), producing a SQL seed of ETSEIB Exam metadata. The local stdio MCP server loads that seed into its SQLite store on first run, and an agent calling `find_subjects` by Subject name or code gets back matching Subjects with their code, name, Degree Plans, Schools and Exam count. This ticket also establishes the project skeleton (TypeScript package `colzes` on the official MCP SDK), the throttled UPCommons client, and the test harness every later ticket uses: an in-memory MCP client driving the real server, plus an HTTP stub of UPCommons serving recorded ETSEIB fixtures. See the spec (`.scratch/colzes-mvp/spec.md`), `GLOSSARY.md` and `docs/adr/`.

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

- [ ] The package builds and the server starts over stdio.
- [ ] A UPCommons stub serves recorded fixtures of real public ETSEIB metadata (discover/search results and item metadata), including messy titles and Exams tagged with several Degree Plans and Schools.
- [ ] The seed builder harvests the configured School scope (configuration, not hardcoded), splits "NAME - CODE" into Subject name and code, dedupes Exams appearing in several collections, and writes a SQL text seed.
- [ ] The server loads the seed into a SQLite store in the per-user data directory on first run.
- [ ] `find_subjects(query)` matches by Subject name and by official code; each result has code, name, Degree Plans, Schools and Exam count.
- [ ] The UPCommons client throttles to about 2 requests/second, sends a descriptive user-agent, and backs off on errors.
- [ ] Tests go through the MCP boundary only (in-memory client + stub); no test touches internals or the schema.
