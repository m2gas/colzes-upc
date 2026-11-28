# 14: Live lookup for Subjects missing from the index

**What to build:** When `find_subjects` finds nothing (or only fuzzy guesses) in the local index, Colzes asks UPCommons' public discover API for the query, adds the matching Exams' metadata to the index, and returns them. This covers Exams accessioned after the seed was built, collections outside the seed's scopes, and a seed that is out of date, with no seed rebuild. It's metadata only (CC0) and makes no content downloads.

**Blocked by:** 01, 02, 04

**Status:** ready-for-agent

- [ ] Trigger: local tiers return no results, or only `fuzzy` ones. Never trigger on a strong local match, so normal searches stay offline.
- [ ] Query: discover search over the Exams community (not just the seed scopes) for the query. Parse the results with the same `toExamRecord` path as the seed and top-up. Only add Exams whose Subject actually matches the query under the local tiers, so a broad full-text hit doesn't pollute the index.
- [ ] Insert in one transaction through the store's normal path, so the FTS index, `kind_counts` and title kinds stay consistent. The new rows survive restarts, and a later seed rebuild doesn't duplicate them.
- [ ] Results from the lookup are marked `match: "live"` (or `source: "live"`), and the tool description explains it.
- [ ] Polite: through the throttled client, a small page budget per lookup (e.g. at most 2 pages), a short timeout, and no repeat lookup for the same folded query within a cooldown.
- [ ] Failure-safe: offline or a failing UPCommons gives the local result plus a note, never an error.
- [ ] Tests at the MCP boundary with the stub. Its `discover` route needs a query filter. Cover: no local match → live hit added and listed by `list_exams` afterwards, strong local match → zero `discover` requests, offline → graceful note, cooldown.
- [ ] README and manual (F4) updated; decision-log section.
