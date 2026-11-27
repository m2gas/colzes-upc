# UPCommons fixtures

`exams.json`: 32 real ETSEIB Exam items recorded from UPCommons' public REST API
(`/server/api/discover/search/objects?f.type=Examen,equals`) on 2026-11-27, about
ten throttled requests, user-agent `colzes-fixture-recorder`. Metadata is public
(CC0). Each entry is `{ scopes, item }`:

- `item`: the discover result's `indexableObject`, verbatim except `_links`.
- `scopes`: the discover scopes the stub returns it for: the ETSEIB sub-community
  plus every ETSEIB Degree Plan collection whose name matches one of the item's
  `dc.audience.degree` values (that is how UPCommons files them).

The sample was picked with keyword queries (física, reavaluació, parcial, control,
quiz, solucions, open access) to cover what later tickets need:

- messy titles: `Examen Parcial`, `Examen  Quiz 1`, `Examen parcial_Quiz`,
  `Exàmen parcial`, `Examen de reavaluació`, `Solucions Segon Control AS – Grup 10`,
  `FÍSICA FONAMENTAL I (...)` filed under Subject `FÍSICA I - 240016`;
- Exams tagged with several Degree Plans and Schools (`FÍSICA DE FLUIDS - 230487`:
  3 plans, 3 Schools), and Exams in both GETI 2010 and GETI 2022 collections
  (dedupe);
- one Exam with no course, Degree Plan or School at all (1995);
- issue dates as `YYYY`, `YYYY-MM` and `YYYY-MM-DD`; languages `cat`, `spa`,
  `eng`, and one Exam tagged `cat` + `spa`;
- all 4 open-access ETSEIB Exams (3 × FÍSICA I, 1 × ELECTROTÈCNIA).

Need more? Record a few more items the same way (stay ≤ 2 req/s, never harvest
the collection) and append them; keep `scopes` consistent with the rule above.

## Exam content

`contents.ts`: the bundles and files the stub serves for three Exams (ticket 05).

- `OPEN_WITH_TEXT` (FÍSICA I, `8998dcf7…`): bundle names and ids, and the ORIGINAL
  and TEXT file names and ids, are the real ones, recorded on 2026-11-27 with five
  throttled requests (`core/items/{id}/bundles`, `core/bundles/{id}/bitstreams`
  for ORIGINAL and TEXT, one HEAD and one GET of content to check headers). Real
  items also have METADATA and LICENSE bundles; the TEXT file is named
  `<pdf name>.txt`.
- `OPEN_WITHOUT_TEXT` (FÍSICA I, `784c5894…`): synthetic bundles, no TEXT bundle.
- `RESTRICTED` (FÍSICA FONAMENTAL I, `2c10bed4…`): synthetic; content answers 401.

All file bodies are synthetic: small PDFs built by `synthetic-pdf.ts` and short
texts. No real PDF or extracted text is committed.
