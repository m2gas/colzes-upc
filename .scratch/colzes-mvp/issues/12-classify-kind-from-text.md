# 12: Classify Exam kind from downloaded text

**What to build:** About 75% of ETSEIB Exams have kind `unknown` because their title names only the term, e.g. "QUÍMICA II (2n quadrimestre)". When an Exam's text is cached (through `get_exam` or `sync_subject`), the server runs the title parser's rules over the text's header (the first page), stores the kind it finds, and records where the kind came from. The result is a deterministic classification in three steps: the title, then the downloaded text, then the agent's own judgement for whatever is still unknown. `unknown` then means only "not downloaded yet, and the title doesn't say".

**Blocked by:** 03, 05, 09

**Status:** ready-for-agent

- [ ] When text is cached, Exams whose title kind is `unknown` are classified from the text header (sequence and includes-solutions too, where found). The title result always wins when it isn't `unknown`.
- [ ] Each Exam records `kind_source`: `title`, `text` or `none`. `list_exams`, `search_exams` and `get_exam` return it, and `kind` filters and `kind_counts` use the merged kind.
- [ ] A text-derived kind survives metadata rebuilds (`SCHEMA_VERSION` bumps), the way cached text does.
- [ ] Existing caches are backfilled: on start, Exams that have cached text but no text-derived kind are classified once, with no network traffic.
- [ ] The header parsing is conservative. It reads only the first part of the text and uses explicit markers ("Examen final", "Examen parcial", "Reavaluació", "Control", ordinals and numbers). A header that names several kinds, or none, stays `unknown`.
- [ ] Measured on real data: on a sample of downloaded open-access Exams, or on synthetic headers taken from real title variants, report how many unknowns become classified. Never download restricted Exams for this.
- [ ] `list_exams` description and the `practice_exam` prompt: replace "about half" with the real share, explain `kind_source`, and tell the agent that syncing a Subject (`sync_subject`) improves its classification.
- [ ] Documented: a README section "How Exam kinds are classified" (title → text → agent), a decision-log section, and Comments here with the measured numbers.
