# 03: One seed format, one owner for index upgrades

**Status:** ready-for-agent
**Blocked by:** none

**Problem:** seed header lines are parsed in `seed-file.ts`, `reparse.ts` and `store.ts`. `store/rows.ts` builds SQL strings that `seed/sql.ts` (`batchInserts`) slices apart and glues again. The index's upgrades are split: some in `Store.open`, the seed scope and title-parser ones in `app.ts`, which needs `topUpWatermark`, `seedTitleParserVersion`, `isSeeded`, `loadSeed` and `replaceSeed` to decide.

- [ ] One module reads and writes the seed header. Rows are rendered from values, not by re-parsing SQL. `renderSeed` on the same data still gives **byte-identical** output: `reparse-seed` on the shipped seed reports 0 changed and an identical file.
- [ ] One call brings the index up to date with a seed (first load, other scopes, newer title parser), behind one interface, and returns or logs the same messages. `app.ts` only wires the server.
- [ ] Everything that survives a rebuild today still does: downloaded text and PDFs, text kinds, the student's default. Startup time on the shipped seed isn't slower: measure first load, rebuild and a normal start before and after, in a temp data dir.
- [ ] **Bug to fix:** `src/top-up.ts` doesn't pass its `signal` to `client.searchExams`, so closing the server during a top-up waits for the request and its retries. Pass it and test it.
- [ ] No re-harvest and no change to `seed/seed.sql`.

## Comments
