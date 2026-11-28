# 12: Classify Exam kind from downloaded text

**What to build:** About 75% of ETSEIB Exams have kind `unknown` because their title names only the term, e.g. "QUÍMICA II (2n quadrimestre)". When an Exam's text is cached (through `get_exam` or `sync_subject`), the server runs the title parser's rules over the text's header (the first page), stores the kind it finds, and records where the kind came from. The result is a deterministic classification in three steps: the title, then the downloaded text, then the agent's own judgement for whatever is still unknown. `unknown` then means only "not downloaded yet, and the title doesn't say".

**Blocked by:** 03, 05, 09

**Status:** done

- [x] When text is cached, Exams whose title kind is `unknown` are classified from the text header (sequence and includes-solutions too, where found). The title result always wins when it isn't `unknown`.
- [x] Each Exam records `kind_source`: `title`, `text` or `none`. `list_exams`, `search_exams` and `get_exam` return it, and `kind` filters and `kind_counts` use the merged kind.
- [x] A text-derived kind survives metadata rebuilds (`SCHEMA_VERSION` bumps), the way cached text does.
- [x] Existing caches are backfilled: on start, Exams that have cached text but no text-derived kind are classified once, with no network traffic.
- [x] The header parsing is conservative. It reads only the first part of the text and uses explicit markers ("Examen final", "Examen parcial", "Reavaluació", "Control", ordinals and numbers). A header that names several kinds, or none, stays `unknown`.
- [x] Measured on real data: on a sample of downloaded open-access Exams, or on synthetic headers taken from real title variants, report how many unknowns become classified. Never download restricted Exams for this.
- [x] `list_exams` description and the `practice_exam` prompt: replace "about half" with the real share, explain `kind_source`, and tell the agent that syncing a Subject (`sync_subject`) improves its classification.
- [x] Documented: a README section "How Exam kinds are classified" (title → text → agent), a decision-log section, and Comments here with the measured numbers.

## Comments

Done on `ticket/12-kind-from-text`. Notes:

- **Parser:** `parseExamHeader(text, subjectName)` and `examHeader(text)` in `src/seed/title-parser.ts`, pure, next to `parseTitle`. The header is the first ≤ 8 non-empty lines and ≤ 600 characters, cut at the first problem ("Problema 1", "Q1", "P1", "Exercici 2.", "1) "). The Subject's name is removed first. Explicit marker phrases are each classified by `parseTitle`, so both parsers share one vocabulary. Several kinds → `unknown`, except that Resit absorbs Final. Solutions need "amb solucions", "enunciat i solucions" and the like, because real headers say "…porten a la solució". "midterm" is now a Partial word for titles too, and changes 0 seed kinds. Bump `HEADER_PARSER_VERSION` when the rules change: the store re-reads every cached text offline.
- **Store:** table `exam_text_kinds` (next to `exam_contents`, not a metadata table, survives `SCHEMA_VERSION` bumps, still v3). It's written in `saveExamContent`'s transaction and backfilled in `Store.open`, `loadSeed` and `addExams` for rows that are missing or outdated. The merged kind is one SQL fragment, `MERGED_KIND_COLUMNS`. The FTS index is unaffected (it holds only title and text).
- **Tools:** `kind_source` (`title` | `text` | `none`) on `list_exams`, `search_exams` and `get_exam`. `get_exam` also returns `kind`, `sequence` and `includes_solutions`. `kind` filters and `kind_counts` use the merged kind. `list_exams` and the prompt say "about 75%" and name `sync_subject`.
- **Maintainer:** `colzes kind-report [--headers] [--json]` reads the local store only.

**Measured (2026-11-28), with no restricted Exam downloaded:**

- Title only (seed): 5,778 of 7,698 unknown (75.1%). That's unchanged, because the text step only applies once an Exam is downloaded.
- Real headers, from the 4 open-access ETSEIB Exams downloaded live through the normal throttled client. All 4 already have a title kind, so there's 0 gain by construction. 2 headers agree with the title (`EXAMEN FINAL`; `Midterm exam` for a Partial). 1 is silent (`EXAMEN DE LABORATORI`). 1 contradicts its title (`REAVALUACIÓ 1a PART` vs "Examen final, 2n quadrimestre"; the title wins). The scratch store had been filled by the pre-ticket code, so `kind-report` on it also exercised the real backfill.
- Synthetic headers from every seed title, in both real layouts (the FÍSICA one-liner in caps and the ELECTROTÈCNIA lines), followed by a problem containing "velocitat final", "volum de control", "pressions parcials" and "com a l'examen final":
  - For the 1,920 titles that name a kind, the header gives the same kind and number in 1,908 (99.4%). The 12 that stay unknown, on purpose: "Examen parcial_Quiz", "Examen Parcial- QUIZ2", "Examen Parcial Control 2" (two kinds); "Control" ×2 and "Control de PI" (bare control); "3 Control"; "Exame Final"; "recuperació parcial" ×4. 0 got a different kind.
  - For the 5,778 kindless titles, 0 headers were given a kind (no false positives from the body or from Subject names like "SISTEMES DE CONTROL…").
- **Not measurable without a login: how many of the 5,778 unknowns the text actually classifies.** That depends on what real restricted headers say. Scanned old Exams (many Subjects from 1994–2013 have no kind in any title) may have no text at all.

**For the maintainer, to measure it on real restricted Exams:**

```sh
npx colzes login
# in your agent: sync_subject 240EI011   (CONTROL DE PROCESSOS, 57 Exams, 33 kindless titles)
#           and/or sync_subject 240171   (TERMOTÈCNIA, 45 Exams, 33 kindless)
npx colzes kind-report --headers
```

Report the "Classified from the text" line, and spot-check the `--headers` output for wrong kinds. Keep the headers private, since they come from restricted Exams. From a checkout, use `node dist/cli.js kind-report`.


**Measured on real restricted Exams (2026-11-28, maintainer logged in):** `sync_subject` 240EI011 (57) and 240171 (45). 102 were downloaded, 0 failed. `kind-report` was run without `--headers`, so only counts were read.
- 240EI011: unknown 33 → 11. Text classified 22 of 33 kindless (66.7%). Kind-named: text agrees 24/24.
- 240171: unknown 33 → 14. Text classified 19 of 33 kindless (57.6%).
- Combined: 41 of 66 kindless classified (62.1%): final 22, partial 15, resit 4. Kind-named: 31 agree, 1 disagrees (the title wins), 4 silent.
- ETSEIB index: unknown 5,778 → 5,737 after these two Subjects.
