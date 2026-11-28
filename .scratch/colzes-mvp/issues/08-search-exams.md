# 08: `search_exams`

**What to build:** An agent can find Exams covering a topic. `search_exams(query, …filters)` runs full-text search over Exam titles and cached text, returning matching Exams with a snippet, and accepts the same filters as `list_exams` plus an optional Subject. Search is plain keyword search; the agent handles Catalan/Spanish/English variants by issuing several queries.

**Blocked by:** 05

**Status:** done

- [x] Full-text search (SQLite FTS5) over titles and cached text, accent-insensitive.
- [x] Results include a snippet and the same fields as `list_exams`.
- [x] Filters: subject_code, year range, kind, language.
- [x] Tool description tells the agent only cached Exams are searched by content, and to try each language.

## Comments

Done on `ticket/08-search-exams`. Notes for later tickets:
- Index: FTS5 table `exam_search(exam_id UNINDEXED, title, text)` (`SEARCH_INDEX` in `src/store/schema.ts`). Both columns hold text folded by `foldForSearch`; the tokenizer folds nothing itself. It is neither a metadata table nor content: it is derived from `exams` + `exam_contents`, so `SCHEMA_VERSION` is unchanged (still 3). It has its own `SEARCH_INDEX_VERSION` (meta key `search_index_version`): bump it when the index definition or the folding changes, and the store recreates and refills it on open. Stores from before this ticket get it built (including already cached text) on first open.
- Consistency: `loadSeed` and the metadata rebuild in `migrate` refill the whole index; `addExams` (top-up) and `saveExamContent` (get_exam) re-index one Exam. `saveExamContent` now writes the text and its index row in one transaction. Anything new that writes `exams` or `exam_contents` must go through these or call `indexExamForSearch`.
- `sync_subject` (09): caching through `ExamReader` → `saveExamContent` makes the text searchable with no extra work.
- Query: plain words, all required (AND), each split like the tokenizer ("d'incerteses" is a phrase "d incerteses"); a trailing `*` makes a prefix. No FTS syntax gets through (`searchWords` / `ftsMatchExpression` in `src/store/search-text.ts`). Ranking: bm25 with title ×4, then newest.
- Result: `list_exams`' fields + `subject` (nullable), `snippet` (original wording, matches in `**bold**`, from the text when it matched, else the title), `matched_in`; plus `total_matches` and `kind_counts` (as in list_exams). Capped at 50.
- `ExamSchema`, `KindSchema` and `LANGUAGE_ALIASES` are now exported from `src/tools/list-exams.ts` and reused.
- Practice-exam prompt (10): the tool description already tells the agent to search once per language and that only downloaded Exams are searched by content; the prompt can suggest `sync_subject`/`get_exam` before content search.
- One test (`test/search-exams.test.ts`, "rebuilds the index from the seed") sets `PRAGMA user_version` in the store file to simulate an older Colzes: the only way to trigger a metadata rebuild from outside. It sets up state only; assertions stay on tool results.
