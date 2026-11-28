# Decision log

Every decision a thread makes while working on Colzes, newest thread last. ADRs (`docs/adr/`) hold the few decisions that are hard to reverse; this log holds everything else, so a later thread can see what was chosen, why, and where it lives.

## How to add an entry

Each thread appends **one section** before it commits, titled `## <date> · <thread or ticket> · <branch>`. Under it, list one bullet per decision:

```md
- **<What was decided>.** <Why, including the alternative rejected>. (`path/to/file.ts`)
```

Record a decision whenever you chose between real options. That includes interpreting an unclear spec, picking a library, choosing a convention, or deferring something. Don't record what the code already makes obvious. If a decision replaces an earlier one, add a new bullet that says so (`Supersedes: <date · thread>`); don't edit the old entry. When a decision turns out to be hard to reverse, also write an ADR and link it.

---

## 2026-11 · Design session (grilling, spike, spec) · `main`

- **Local stdio server with a per-user UPC login.** Exams are restricted to UPC and all rights reserved, so we keep no central copy. See [ADR 0001](adr/0001-local-server-with-per-user-upc-login.md).
- **Login captures the UPCommons token from a browser sign-in.** UPC requires 2FA and UPCommons' password login rejects UPC accounts. Keeping the SSO cookie is deferred because it unlocks every UPC service. (ADR 0001)
- **The agent composes Practice Exams. The server has no generation and no grading.** See [ADR 0002](adr/0002-agent-composes-practice-exams.md).
- **Start with ETSEIB, then expand to other Schools.** Scope lives in `config/scope.json`.
- **Ship a SQL seed of metadata, top it up incrementally on start, and download Exam content on demand.**
- **Subject = official code.** The same course under a new code is a different Subject. Semester is ignored because Subjects move within a syllabus, and what matters is consistency within a Subject. (`GLOSSARY.md`)
- **Exam kinds are Final, Partial (numbered, including "Examen 1/2"), Resit and Quiz (including "Control").** (`GLOSSARY.md`)
- **Stack: TypeScript, the official MCP SDK, `node:sqlite` with FTS5 (Node ≥ 22.13), vitest.**
- **Name: Colzes.**
- **Tests use one seam at the MCP boundary, with UPCommons faked by an HTTP stub of recorded fixtures.** (spec, Testing decisions)
- **The issue tracker is local markdown under `.scratch/`.**
- **Accents can be ignored in matching. An empty index is acceptable.**
- **Licence: MIT.** It covers Colzes' code only; Exams remain all rights reserved and their metadata CC0. (`LICENSE`)

## 2026-11 · Ticket 01: tracer bullet · `ticket/01-tracer-bullet`

- **All UPCommons traffic goes through one throttled client.** It keeps one request in flight with 500 ms between requests, sends a descriptive user-agent, backs off exponentially and honours Retry-After. New calls become methods on `UpcommonsClient` so they inherit this. (`src/upcommons/client.ts`)
- **The seed is a deterministic SQL text file built from `config/scope.json`.** The builder splits "NAME - CODE" and dedupes Exams across collections. (`colzes build-seed`)
- **The store owns the schema and rebuilds metadata tables from the seed when `SCHEMA_VERSION` changes.** (`src/store/schema.ts`)
- **Mapping an `ExamRecord` to rows happens only in `store/rows.ts`.** The seed renderer and future inserts share it.
- **Tool convention: one file per tool in `src/tools/` exporting a `RegisterTool`, plus one line in `index.ts`.** Each tool returns `structured({...})` with an `outputSchema`.
- **All name matching goes through `foldForSearch`.** (`src/store/search-text.ts`)
- **The harness is an in-memory MCP client plus an HTTP stub serving 32 recorded real ETSEIB Exams, plus a stdio smoke test of the built binary.** (`test/README.md`)

## 2026-11 · Ticket 02: subject discovery · `ticket/02-subject-discovery`

- **`foldForSearch` folds accents, case and the Catalan middle dot.**
- **Acronyms are derived at query time (`acronymOf`), not stored.** This avoids a schema change. (`src/store/search-text.ts`)
- **Matching is exposed to SQL as `colzes_match(name, query)`.** It returns 0 for no match, 1 for a name fragment and 2 for an acronym, which also ranks results.
- **The `school` and `degree_plan` filters accept an acronym or a name fragment.** A filtered Subject still reports its full Degree Plans, Schools and Exam count.
- **`list_degree_plans` counts distinct Exams per Degree Plan.** With `school`, it counts only Exams also tagged with that School.
- **New fixtures are opt-in (`stub.addExams`), and `exams.json` stays untouched.** (`test/fixtures/upcommons/electrotecnia-older-plans.json`)

## 2026-11 · Ticket 03: list_exams and title parsing · `ticket/03-list-exams`

- **Titles are parsed at seed time in a pure function.** Kind, sequence and includes-solutions are stored as columns (schema v2), so the parser doesn't run at query time. (`src/seed/title-parser.ts`)
- **An all-caps prefix before "(" is treated as the Subject name and ignored.** Otherwise "CONTROL DIGITAL (Examen, …)" would parse as a Quiz.
- **Kind precedence: a Recull (bundle) becomes `unknown`, then resit > quiz > partial > final.**
- **An ordinal before Parcial/Control wins over a number after it.** "3r Parcial 1" → Partial 3.
- **Bare "Examen 1/2" Partials are deferred.** No recorded title had that form.
- **`list_exams` returns `languages` as an array** because one Exam is tagged both `cat` and `spa`.
- **`list_exams` returns `kind_counts` computed with every filter except kind.** That lets the agent see how many Exams are `unknown`.
- **Title-variant fixtures are not served by default.** (`test/fixtures/upcommons/title-variants.json`)

## 2026-11 · Ticket 04: top-up and status · `ticket/04-top-up-status`

- **"Newer" means a later `dc.date.accessioned`.** `dc.date.issued` would miss old Exams uploaded late, and the discover API has no `lastModified` sort.
- **The top-up pages newest-first and stops at the first Exam older than the store's newest.** It adds everything it found in one transaction, and only after every scope was read.
- **The seed records its scope ids (`-- scope-ids:` header), so the top-up covers exactly the seed's scope.** Seeds without the header skip the top-up.
- **The top-up runs in the background after start and never blocks the handshake.** Its outcome is in `status().index.top_up`. The harness waits for it by default.
- **`status()` returns `{ index: {...} }`, leaving room for a sibling `session` object in ticket 06.**

## 2026-11 · Ticket 05: get_exam for open access · `ticket/05-get-exam`

- **Every request goes through `PoliteHttp.attempt`.** That is the single place where ticket 06 adds the session header. (`src/upcommons/client.ts`)
- **A 401/403 becomes `ExamReadError` with reason `needs_session`.** (`src/exams/reader.ts`)
- **`ExamReader` downloads an Exam once, then serves it from the cache with no HTTP.** For text, it tries UPCommons' TEXT bundle first and falls back to its own extraction.
- **PDF text extraction uses `unpdf` 1.x.** It is pure JS with no native dependencies. Version 2.x needs Node ≥ 24.
- **Cached text lives in `exam_contents`, which is not a metadata table, so it survives `SCHEMA_VERSION` bumps.** PDFs are files under `<data dir>/pdfs/`.
- **PDFs are exposed as the MCP resource template `colzes://exams/{exam_id}/pdf`, registered next to the tool.** `get_exam` also returns them as a `resource_link`. (`src/tools/get-exam.ts`)
- **Fixture PDFs are synthetic.** They cover one Exam with a TEXT bundle, one without, and one restricted (401). (`test/fixtures/upcommons/contents.ts`)

## 2026-11 · Merge of 01–05 · `main`

- **`list_exams.cached` is set by `EXISTS` on `exam_contents`, and `status.exams_cached` counts `exam_contents`.** This wires ticket 03 and ticket 04 to ticket 05's cache. (`src/store/store.ts`)
- **`SCHEMA_VERSION` is bumped to 3.**
- **The get_exam tests count only content requests (`core/…`), because the startup top-up now makes metadata requests.** This is a stopgap; the `fix/test-traffic-categories` thread replaces it with request categories in the stub.

## 2026-11 · Fix: test traffic categories · `fix/test-traffic-categories`

- **The stub tags every request with a traffic category: `discover`, `content`, `auth` or `unknown`.** Tests assert with `stub.requestsOf(category)`, never on the total count, because the startup top-up (and, later, session renewal) adds background traffic. Supersedes: 2026-11 · Merge of 01–05 (the `contentRequests` path filter). (`test/support/upcommons-stub.ts`, `test/README.md`)
- **Categories are declared once, on the stub's `ROUTES` table, the only place that knows URL paths.** Tests never filter by path; a new kind of traffic gets a new category in the stub.
- **The `auth` category is already classified, though it still answers 404.** Ticket 06 serves it.
- **No switch to disable the startup top-up was added.** The real server always runs it, and with categories tests don't need to switch it off. `startColzes` still waits for it by default. Tests take a category's count as a baseline after the steps they don't care about.
- **`stub.requests` stays for checks that apply to every request (such as the user-agent), not for counting.**

## 2026-11 · Ticket 10: practice-exam prompt · `ticket/10-practice-exam-prompt`

- **The prompt is named `practice_exam`, titled "Practice Exam".** Snake case matches the tool names; the spec's "practice exam" is the title the student sees. (`src/prompts/practice-exam.ts`)
- **Prompts get their own registry, `PROMPTS` in `src/prompts/index.ts`, looped over in `app.ts` after `TOOLS`.** Putting the prompt in `TOOLS` would have worked (same signature) but mislabels it, and tickets 06/08 edit `tools/index.ts` in parallel. `RegisterPrompt` takes the same `ToolContext` so a future prompt can read the store. (`src/prompts/index.ts`, `src/app.ts`)
- **The wording is a pure function in its own module, `practice-exam-text.ts`, separate from registration.** So it can be edited without touching the MCP wiring.
- **All four arguments are free-text strings; only `subject` is required.** MCP prompt arguments are strings, so `solutions` is parsed leniently (no/n/false/sense/sin/without… → no) rather than rejected as a non-enum.
- **Defaults: solutions yes (in a separate section after the questions), topics = the whole Subject weighted like its Exams, length = a typical Final judged from the source Exams.** Rejected defaulting solutions to no: checking answers is the common case, and the solutions are kept apart so the student can attempt first.
- **The prompt is static text; it doesn't resolve the Subject server-side.** The agent calls `find_subjects` and asks the student when several Subjects match (ADR 0002: the server guides, the agent acts). Argument completion is deferred.
- **The prompt tells the agent `search_exams` only sees cached text, so to read Exams with `get_exam` first and search again.** Ticket 08's tool description says the same; the tests reference it by name but never call it.
- **Citations: after each question, the source Exams' title, year and `upcommons_link`, plus a final source list. The agent must say what is missing instead of inventing material presented as real.** (`src/prompts/practice-exam-text.ts`)
- **The prompt mentions `status` (login check) but not `sync_subject`, which doesn't exist yet (ticket 09).**
- **The test checks that the tools the prompt names are offered by `listTools`, excluding `search_exams` until 08 merges.** That catches a renamed tool without depending on 08. (`test/practice-exam-prompt.test.ts`)
