# 02: Subject discovery: filters, accents, acronyms, `list_degree_plans`

**What to build:** Students can find their Subject the way they actually refer to it. `find_subjects` matches regardless of accents and case ("fisica i" → "FÍSICA I"), by acronym (derived from initials, skipping Catalan/Spanish stopwords, e.g. "ESTRUCTURES DE DADES I ALGORISMES" → "EDA", since UPCommons has no acronym field), and can be filtered by School or Degree Plan. Subjects sharing a name across plans are returned separately, never merged. `list_degree_plans(school?)` lets the agent map "I'm in GETI 2022" to the exact Degree Plan name.

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] Accent- and case-insensitive name matching.
- [ ] Acronym matching derived from Subject names.
- [ ] `school` and `degree_plan` filters on `find_subjects`.
- [ ] Same-name Subjects with different codes are returned as separate results.
- [ ] `list_degree_plans(school?)` returns Degree Plan names with Exam counts.
- [ ] Covered by MCP-boundary tests against the stub fixtures.
