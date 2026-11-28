# UPCommons fixtures

`exams.json`: 32 real ETSEIB Exam items recorded from UPCommons' public REST API
(`/server/api/discover/search/objects?f.type=Examen,equals`) on 2026-11-27, about
ten throttled requests, user-agent `colzes-fixture-recorder`. Metadata is public
(CC0). Each entry is `{ scopes, item }`:

- `item`: the discover result's `indexableObject`, verbatim except `_links`.
- `scopes`: the discover scopes the stub returns it for: the ETSEIB sub-community
  plus every ETSEIB Degree Plan collection whose name matches one of the item's
  `dc.audience.degree` values (that is how UPCommons files them).
  The loaders in `index.ts` also add the Exàmens community (`SCOPES.EXAMS`) to
  every item, since that parent community's discover scope includes them all.
  It isn't written in the JSON files.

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

`electrotecnia-older-plans.json`: 2 more real ETSEIB items recorded the same way
(ticket 02), kept out of `exams.json` so the default stub and its counts stay
unchanged. Tests opt in with `stub.addExams(...)`. They are ELECTROTÈCNIA Exams
filed under older codes, `240053` (GETI 2010, Materials 2010, Matemàtiques 2009)
and `23702` (Enginyeria Industrial Pla 1994, tagged with EEBE too). Together with
`ELECTROTÈCNIA - 240761` in `exams.json` they cover one Subject name shared by
several codes.

`title-variants.json`: 23 more real ETSEIB Exam items, same format and source,
recorded on 2026-11-27 with about fifteen throttled keyword queries (Reava,
Recull, "1er Control", "Quiz 2", "5è quadrimestre", "enunciat i solucions",
"Parcial - 2", "3r Parcial", "parcial 1 2n quadrimestre"). They cover the title
variants `list_exams` parses (`Examen Reava`, `Examen Parcial - 2`, `3r Parcial 1`,
`1er Control`, `Quiz2- …`, `Examen final de reavaluació …: enunciat i solucions
genèriques`, `Recull d'exàmens`, `(5è quadrimestre)`, `CONTROL DIGITAL (Examen, …)`,
one Exam with no issue date). Their `scopes` hold only the ETSEIB sub-community.
The stub doesn't serve them by default, so counts in other tests stay as they are;
use `useUpcommonsStub({ exams: [...recordedExams(), ...titleVariantExams()] })`.

`similar-names.json` (find_subjects ranking): 6 more real ETSEIB Exams, one per
Subject, picked because their names sit close to Subjects already in the
fixtures: `ASTROFÍSICA I COSMOLOGIA - 230488`, `FÍSICA I - 21763` and
`FÍSICA II - 22861` (same names as 240016 and 240026 under older codes),
`CÀLCUL INFINITESIMAL I - 21702`, `EL SISTEMA ELÈCTRIC - 820731` (one edit
away from "sistemes") and `ADAS (ADVANCED DRIVER ASSISTANCE SYSTEMS) I SISTEMES DE
RADIOFREQÜÈNCIA - 240274` (a fifth Subject with "SISTEMES" in its name). Unlike the files above, they were **not fetched again**:
that thread made no UPCommons traffic, so each item was rebuilt from its rows in
the committed `seed/seed.sql` (harvested from UPCommons in ticket 11). Every field
the seed keeps is real (uuid, handle, uri, title, course, Degree Plans, Schools,
languages, issued, accessioned, lastModified, open/restricted). Fields it doesn't
keep follow the recorded items' shape: authority ids are `null`, `place`/`confidence`
are defaults, `dc.rights.access` uses the two wordings seen in `exams.json`, and
`dc.audience.educationlevel`, `dc.publisher` and the `relation.*` fields are left
out. Their `scopes` hold only the ETSEIB sub-community. Opt in with
`useUpcommonsStub({ exams: [...recordedExams(), ...similarNameExams()] })`.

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

`withContentForEveryExam(ids, open)` (ticket 09) adds a synthetic ORIGINAL bundle
(one PDF, no TEXT, text `syntheticExamText(id)`) for each listed Exam without
recorded content, restricted unless in `open`. `FISICA_I_OPEN` and
`FISICA_I_RESTRICTED` list the 8 Exams the fixtures file under FÍSICA I - 240016.

`outside-seed.json` (ticket 14, live Subject lookup): 6 real Exams from Schools
outside the ETSEIB seed, recorded on 2026-11-28 from the same API while probing
how `query=` behaves (8 throttled requests in all, Colzes' user-agent), with
`_links` dropped. Their `scopes` hold only the Exams community
(`760da645-…`): the stub serves that scope with every Exam, so only a
community-wide search finds them. They are 3 × `ALGORÍSMIA I PROGRAMACIÓ 1 -
270204` (FIB; one accessioned 2026-11-06), 2 × `PROGRAMACIÓ I - 340371`
(EPSEVG) and 1 × `PROGRAMACIÓ I ESTRUCTURES DE DADES - 230906` (ETSETB), which
UPCommons returns for the phrase "programació i" but which doesn't match
"programació 1" under the local tiers (its "I" is "and"). Not served unless a
test asks: `useUpcommonsStub({ exams: [...recordedExams(), ...outsideSeedExams()] })`.

`recuperacio-titles.json` ("Recuperació" as a Resit): 20 real Exams whose titles
say "recuperació" / "recuperación", from FIB, EPSEVG, ETSEIB, Nàutica, EPSEM, FME,
Camins, EPSEB and Òptica, picked to cover each wording: standalone (`Examen Recuperació`,
`(Recuperació)`, `Examen final de recuperación`, `C2 - PROVA FINAL - Recuperació
(Q1) …`), retakes of a Partial or Control (`Recuperacio 1r parcial`, `Examen
recuperació parcials 1 i 2 …`, `Recuperació control`), retakes of something else
(`tema 4`, `temes 1,2 i 3`, `de Laboratori`, `Part 1`, `Recuperación 2`) and the
Subject `RECUPERACIÓ DE LA INFORMACIÓ`. Like `similar-names.json`, they were
**not fetched again**: each item was rebuilt from its rows in the committed
`seed/seed.sql`, with the same field rules. Their `scopes` hold only the Exàmens
community, so only an all-Schools seed harvests them. Opt in with
`useUpcommonsStub({ exams: [...recordedExams(), ...recuperacioExams()] })`.
