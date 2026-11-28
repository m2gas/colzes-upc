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

## 2026-11-28 · Ticket 06: session, restricted reads and renewal · `ticket/06-session`

- **The token is stored in `<data dir>/session.json` with mode 0600, written atomically (temp file + rename). The data dir is created 0700 if missing.** It sits with the rest of the student's local data, so "delete the data folder" removes everything. The OS keychain (the spec's "where available") is deferred. It needs a native dependency (`keytar` is unmaintained) or per-OS CLIs (`security`, `secret-tool`, which libsecret may not provide), and headless Linux often has no keyring. On Windows the mode is ignored, and the file relies on the user-profile ACLs. Revisit the keychain if we ever store anything broader than a 30-minute UPCommons token. (`src/session/token-file.ts`)
- **`Session` (in `src/session/session.ts`) owns the token's state (none, active, expired, rejected, unreadable). The HTTP client only asks it for a `bearer()` and reports a 401 with `rejected()`.** That keeps the client the only module making requests, without it knowing about files or timers. The client depends on the narrow `SessionAuth` interface in `client.ts`, not on `Session`.
- **Expiry comes from the JWT's `exp` claim, read locally without checking the signature.** UPCommons validates the token. Polling `authn/status` would only add traffic.
- **The token goes on every request while it's usable, as ticket 05 planned, but never once it's expired, rejected or unreadable.** An expired token isn't renewed either, because DSpace refuses that, so the student must log in again.
- **A 401 on a request that carried the token marks the session rejected and retries the request once without it.** Open-access reads and the top-up keep working when the session dies mid-run, for example after a logout in the browser. Only a 401 counts as rejection. A 403 on renewal is usually a CSRF problem, so it's treated as transient and retried a minute later, to avoid forcing a login because of our own bug.
- **Renewal runs 5 minutes before expiry, at most once per second, and the fresh token is written back to the file.** The next run starts with the newest token. A login that lands mid-renewal wins: the renewal's result is dropped. Timers are `unref`'d, so they never keep the process alive.
- **Renewal fetches a fresh CSRF token every time (GET `security/csrf`), then POSTs `authn/login` with the bearer token, the `X-XSRF-TOKEN` header and the CSRF cookie.** This follows the login spike. Caching CSRF across renewals isn't worth it at one renewal per 25 minutes. Both requests go through `PoliteHttp`, so they're throttled like everything else. (`UpcommonsClient.renewSession`)
- **The token file is re-read whenever its mtime changes, and checked every minute while there's no usable token.** `colzes login` and `colzes logout` (ticket 07) then take effect without restarting the MCP server.
- **`status().session` is `{ logged_in, expires_at, message }`.** The `message` says why the student isn't logged in and to run `colzes login`. It's a sibling of `index`, as ticket 04 left room for.
- **The `needs_session` message now keeps "restricted to the UPC community" and appends the session's reason (not logged in, expired, no longer accepted) plus the `colzes login` instruction.** `ExamReader` gets that reason through a small `LoginAdvice` interface, which `Session` implements.
- **`createColzes` requires a `session`, and the caller hands the same `Session` to the HTTP client.** It's required, not optional, so a caller can't forget the wiring and silently send no token. (`src/app.ts`, `src/main.ts`, `test/support/harness.ts`)
- **The stub issues DSpace-like JWTs (`issueToken`), serves `security/csrf` (204 plus header and cookie) and POST `authn/login` (it checks CSRF, then the bearer token, and answers with a fresh token in `Authorization`), and has `revokeSessions()`.** Restricted files answer 200 only with a live token. Routes now declare their HTTP method, and other methods answer 405. (`test/support/upcommons-stub.ts`)
- **The harness stores the token with the production `writeSessionToken` before start (`sessionToken`) and exposes the server's log lines (`logs`).** Tests can then check the token never appears in logs or tool output.
- **One test checks the token file's mode via `sessionFilePath`, which bends the "never assert on files" rule.** User-only storage is an acceptance criterion and can't be seen through MCP. The test uses the exported path, not a hardcoded layout, and is skipped on Windows.
- **Renewal tests shorten the margin (`renewBeforeMs`) instead of faking timers.** Fake timers would also freeze the client's throttle sleeps and the HTTP stub.

## 2026-11 · Ticket 08: search_exams · `ticket/08-search-exams`

- **One FTS5 table, `exam_search(exam_id UNINDEXED, title, text)`, holding text pre-folded by `foldForSearch`.** Folding stays in one place (accents, case, Catalan middle dot); FTS5's own `remove_diacritics` would split "intel·ligent" and disagree with `find_subjects`. The tokenizer is `unicode61 remove_diacritics 0`. (`src/store/schema.ts`)
- **The search index is derived, not a metadata table, so `SCHEMA_VERSION` stays 3.** It has its own `SEARCH_INDEX_VERSION` (meta `search_index_version`); a mismatch, including a store from before this ticket, recreates and refills it on open. (`src/store/store.ts`, `ensureSearchIndex`)
- **Keep it consistent at every writer: full refill on `loadSeed` and on the metadata rebuild in `migrate`; one-row re-index in `addExams` and `saveExamContent`.** Rejected: SQLite triggers (they would tie the stored schema to a JS function every connection must register, and spread the rule over triggers on two tables) and rebuilding on every start (wasteful at 7.7k Exams).
- **`saveExamContent` writes the text and its index row in one transaction.** Otherwise a crash between them would leave a cached Exam unsearchable.
- **Rows are keyed by `exam_id`, not by `exams.rowid`.** `exams` has a TEXT primary key, so VACUUM could renumber its rowids; the delete by an unindexed column scans the index, which is cheap at this size.
- **Queries are plain words, all required; a trailing `*` makes a prefix; nothing else is syntax.** Each word is split like the tokenizer and quoted as a phrase, so `OR`, `NOT`, quotes and colons are just text. Rejected: passing FTS5 syntax through (agents would trip on it and it could error). (`searchWords`, `ftsMatchExpression` in `src/store/search-text.ts`)
- **Ranking: bm25 with title weighted 4× text, then newest first.** A title match is a stronger signal than a word somewhere in a long text.
- **Snippets are built in JS from the original text, not by FTS5 `snippet()`.** `snippet()` would return the folded (lowercase, accentless) copy. A per-character fold keeps offsets back to the original; matches are marked `**bold**`; the window with the most distinct query words wins. From the text when it matched, else the title.
- **Results reuse `list_exams`' fields and add `subject` (nullable), `snippet`, `matched_in`, plus `total_matches` and `kind_counts`.** `subject` because search spans Subjects; `kind_counts` so the 'unknown' kind warning works as in `list_exams`. Capped at 50, with `total_matches` to tell the agent to narrow. (`src/tools/search-exams.ts`)
- **Search covers titles plus cached text only, not Subject names.** As the spec says; `find_subjects` covers names.
- **`ExamSchema`, `KindSchema` and `LANGUAGE_ALIASES` are exported from `list-exams.ts` rather than moved.** Keeps the diff small while tickets 06 and 10 run in parallel. `Store.listExams` was left untouched for the same reason; `searchExams` repeats its row mapping.
- **The upgrade test (downloaded text stays searchable after a metadata rebuild) is kept, and the store internals it needs live in one harness helper, `simulateOlderStore(dataDir)`.** It sets the store's `user_version` to an earlier schema so the next start rebuilds the metadata tables. Test files stay at the MCP boundary; `test/README.md` now allows `support/` helpers, and only them, to touch internals to set up states the boundary can't reach. Rejected: opening SQLite in the test file, a test-only schema-version option on `createColzes` (it would put a test setting in the production API), and dropping the test (nothing else covers the upgrade path that relies on `exam_contents` surviving `SCHEMA_VERSION` bumps). Decided with the main session. (`test/support/harness.ts`, `test/search-exams.test.ts`, `test/README.md`)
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

## 2026-11-28 · Ticket 09: sync_subject · `ticket/09-sync-subject`

- **One `ExamReader` per server, built in `createColzes` and shared through `ToolContext.reader`.** `get_exam`, the PDF resource and `sync_subject` then share download-once and the in-flight dedupe, so a `get_exam` during a sync never downloads the same Exam twice. Rejected: a second reader inside `sync_subject` (two in-flight maps, duplicate downloads). As ticket 05 suggested. (`src/tools/context.ts`, `src/app.ts`, `src/tools/get-exam.ts`)
- **Sync logic in `src/exams/sync.ts` (`syncSubject`), the MCP wiring in `src/tools/sync-subject.ts`.** Same split as `ExamReader` / `get_exam`: the tool only handles progress, cancellation and the unknown-Subject error.
- **Exams are synced one after another, never in parallel; the client's throttle is the only pacing.** Parallel reads would just queue behind the client's single in-flight request, and the spec forbids working around the throttle.
- **Result: `downloaded`, `skipped`, `failed` counts, plus `skipped_needing_login`, `login_message` and a per-Exam `exams` list with `outcome`, `reason` and `message`.** The ticket asks for the three counts "with reasons"; the separate login count lets the agent tell "all done" from "log in and sync again" without scanning the list. `login_message` is `Session.loginInstruction()` once, rather than repeating it on every Exam. Reasons: `already_cached`, `needs_login`, `no_pdf`, `upcommons`.
- **Restricted Exams without a usable session are skipped up front, with no request.** Asking UPCommons only to receive a 401 per Exam would waste throttled requests. A 401 that still happens (session revoked mid-sync) is reported as `needs_login`, not as a failure; ticket 06's `Session` then marks the session rejected, so the remaining restricted Exams are skipped without requests.
- **"Already cached" is checked per Exam right before reading it, not from the listing taken at the start.** A `get_exam` running meanwhile may cache an Exam; counting that as a sync download would be wrong.
- **A failed Exam doesn't stop the sync; syncing again retries only what's missing.** The tool is marked `idempotentHint: true`, `readOnlyHint: false` (it writes to the local cache).
- **Progress notifications, one per Exam, when the client sends a `progressToken`; cancellation stops before the next Exam.** A Subject with dozens of Exams takes minutes at 2 req/s, longer than many clients' default request timeout; clients that reset the timeout on progress can wait it out. Rejected: returning early and syncing in the background (a second "is it done?" tool for little gain in the MVP).
- **`search_exams`' description and the `practice_exam` prompt now name `sync_subject` as the way to make a whole Subject searchable.** Supersedes: 2026-11 · Ticket 10 ("The prompt mentions `status` but not `sync_subject`"). The prompt test now also checks `search_exams` and `sync_subject` are offered, since 08 has merged. Supersedes: 2026-11 · Ticket 10 (excluding `search_exams` until 08 merges). (`src/prompts/practice-exam-text.ts`, `test/practice-exam-prompt.test.ts`)
- **Fixture helper `withContentForEveryExam(ids, open)` plus the FÍSICA I Exam id lists, in `contents.ts`.** Only 3 of FÍSICA I's 8 Exams have recorded content, so a whole-Subject sync would otherwise be mostly "no PDF" failures. Opt-in, so `recordedContents()` and other tests' traffic stay unchanged. (`test/fixtures/upcommons/contents.ts`, `test/fixtures/upcommons/README.md`)
- **Tests assert on `content` traffic only: no 401s and no bearer tokens without a session, exact content-request counts for a known set of Exams, and ≥ 485 ms between content requests under production throttling.** (`test/sync-subject.test.ts`)

## 2026-11-28 · Ticket 07: `colzes login` / `colzes logout` · `ticket/07-login`

- **Login polls the page state for the UPCommons web app's `dsAuthInfo` (cookie, then local and session storage) and takes its `accessToken`.** The login spike found the token there. Rejected: intercepting the network response that carries the token (it ties us to the OIDC callback's exact request), and reading every cookie (we'd hold the SSO cookies in memory for no reason). The adapter only reads the UPCommons origin's `dsAuthInfo` entries; the pure `extractUpcommonsToken` parses them (URL-encoded or plain JSON). (`src/session/login.ts`, `src/session/playwright-browser.ts`)
- **The browser sits behind a small seam: `LoginBrowser.open(url)` → `LoginWindow { readAuthState(), close() }`.** `login()` and `logout()` hold all the logic (polling, checking, storing, closing) and are tested with a scripted fake window plus the UPCommons stub. Only the Playwright adapter is untested automatically. (`test/login.test.ts`, `fakeLoginBrowser` in `test/support/harness.ts`)
- **The login opens `<UPCommons origin>/login`, derived from `COLZES_UPCOMMONS_URL`'s origin; no separate setting.** The student picks the UPC sign-in there. Rejected: jumping straight to `server/api/authn/oidc` (it skips the web app, which is what writes `dsAuthInfo`). Unverified against the real site; it's in the manual check.
- **A captured token is stored only if its JWT `exp` is in the future and UPCommons' `GET authn/status` says `authenticated`.** Then `colzes login` never reports success with a token the server can't use. A refused token is remembered and not checked again, and the poll keeps waiting. `UpcommonsClient.sessionStatus` treats a 401 as "not authenticated". (`src/upcommons/client.ts`)
- **The token is written only through ticket 06's `writeSessionToken`.** `Session`'s JWT reader is exported as `tokenExpiry` for login and logout, rather than a second copy. (`src/session/session.ts`)
- **Login waits at most 10 minutes, polls once a second, and ends with an error as soon as the student closes the window (no pages left).** The browser is always closed, success or failure.
- **Browser: `playwright-core` (about 14 MB unpacked, no install script, no bundled browser).** It tries `COLZES_BROWSER` (an executable path), then the installed Chrome (`channel: "chrome"`), then Edge (`"msedge"`), then a Chromium from `npx playwright install chromium`. If none works, it says which to install. Rejected: the `playwright` package plus a bundled Chromium (about 150 MB downloaded for every `npx` user, for one login window). Most students already have Chrome or Edge. `playwright-core` is loaded with a dynamic `import()`, so the MCP server never loads it. (`package.json`, `src/session/playwright-browser.ts`)
- **Each login gets its own temp directory (`colzes-login-*`), and the process's TMPDIR/TEMP/TMP point at it before Playwright loads. It is deleted when the login ends, and on exit (Ctrl-C).** Playwright's `launch()` already uses a throwaway profile, but a failed channel probe (Chrome not installed) left empty `playwright_*_profile-*` and `playwright-artifacts-*` folders in `/tmp` in a real run. With one directory of ours, "delete the profile afterwards" (ADR 0001) is one `rm -rf` we control. That's acceptable because the `colzes login` process does nothing else. We also clear the context's cookies before closing.
- **Logout: if the stored token is still live, `POST authn/logout` with the bearer token and CSRF, then always delete the token file.** A 401 counts as logged out, since UPCommons already ended the session. An expired or unreadable token is deleted with no request. If UPCommons can't be reached, the token is still deleted, the command says the remote session ends by itself within 30 minutes, and it exits 1. Removing the session from the machine is what the student asked for. The CSRF handshake is now shared by renewal and logout (`fetchCsrf`). (`src/session/login.ts`, `src/upcommons/client.ts`)
- **CLI messages go to stderr with the `[colzes]` prefix, like the rest of the CLI, and never include the token.** `colzes logout` with no session prints "Not logged in" and exits 0. (`src/main.ts`)
- **The stub gains `GET authn/status` (200 with `authenticated`) and `POST authn/logout` (CSRF, then bearer, then revoke that token, 204), both in the `auth` category.** (`test/support/upcommons-stub.ts`)
- **The logout test proves the token stops working at UPCommons by writing the old token back and seeing a restricted `get_exam` fail.** That checks the behaviour instead of filtering stub traffic by path (test/README forbids that). "Only the token is stored" reads every file in the data dir, the same exception ticket 06 made for the file mode. (`test/login.test.ts`, `test/README.md`)
- **The README isn't touched here.** Ticket 11 is writing it in parallel. Ticket 07's Comments list what it should say about login.
- **Ticket 07 stays `ready-for-human`, with a step-by-step manual check in its Comments.** The real UPC sign-in needs the maintainer's account and two-factor. The Playwright adapter was smoke-tested against a local page with a downloaded Chromium.
## 2026-11-28 · Ticket 11: real ETSEIB seed and release · `ticket/11-seed-release`

- **The real seed was harvested once, with the client unchanged, at page size 100.** One probe with `size=200` returned 100 items while reporting `size: 200`/`totalPages: 39`. A larger page size would silently skip Exams, so `PAGE_SIZE` stays 100, the most UPCommons serves. One clean pass of 77 pages, no retries. (`src/seed/build.ts`, unchanged)
- **The seed is committed uncompressed at `seed/seed.sql` (7.96 MB; 0.80 MB gzipped).** That's where `DEFAULT_SEED_PATH` already points. Git and the npm tarball (825 kB) both compress it already, so gzipping would save almost nothing in transfer while losing the reviewable diffs the spec asks for. Rejected: `seed.sql.gz` plus decompression in `app.ts`. Revisit if more Schools push it past about 50 MB. (`seed/seed.sql`)
- **The 75% `unknown` kind share is accepted, and the parser is unchanged.** The unknown titles carry no kind (only "(2n quadrimestre)" or "Examen 1r quadrim."). The spec's "about half" was an estimate. The README quotes the real figure, so students know a kind filter hides most Exams.
- **Upstream oddities are kept as UPCommons publishes them** (one Exam issued in 2029, 37 with no year). The seed mirrors UPCommons, and correcting data by hand would be lost on the next rebuild.
- **`main.ts` is not touched for `login`/`logout`.** The existing dispatch already receives `colzes login` (`cli.ts` passes all of argv), and ticket 07's branch adds the two `if` lines in the same place. Adding placeholders here would only create a merge conflict.
- **Packaging: `files` ships `dist/**/*.js`, `config` and `seed` (no source maps, since their sources aren't shipped). `build` cleans `dist/` first, so stale modules never get packed. `prepare` builds and `prepublishOnly` runs typecheck plus tests. Added `repository` and `keywords`.** `version` stays 0.0.0: bumping it is part of the maintainer's publish decision. (`package.json`)
- **README: user-facing setup first (requirements, `npx`, configs for Claude Code, Claude Desktop and Cursor, login/logout, tools, prompt), then privacy and licences, then development and seed rebuild.** The login section describes ticket 07's implementation (Chrome, then Edge, `COLZES_BROWSER`, a temporary profile) as found on its branch, so it is accurate once 07 merges. MCP config uses `npx -y` so clients don't hang on the install prompt; there's a Windows `cmd /c` note for Claude Desktop. (`README.md`)
- **Ticket status is `ready-for-human`, not done.** Only publishing (after 07 merges and a version bump) remains, and that's the maintainer's decision. Nothing was published or pushed.

## 2026-11-28 · Ticket 12: Exam kind from downloaded text · `ticket/12-kind-from-text`

- **The header parser lives next to the title parser and reuses its rules: `parseExamHeader(text, subjectName)` in `title-parser.ts`, pure.** It finds explicit marker phrases in the header and classifies each one with `parseTitle`, so kind words, ordinals and numbers are defined once. Rejected: running `parseTitle` on whole header lines. Its bare `final` and `control` match problem text ("temperatura final", "volum de control"). (`src/seed/title-parser.ts`)
- **Header = the text's first non-empty lines, at most 8 lines and 600 characters, cut at the first problem** ("Problema 1", "Q1", "P1", "Exercici 2.", "1) "). The text has no reliable page breaks: UPCommons' TEXT bundle and our extraction lay pages out differently. So "the first page" is approximated by "before the first problem". The cut works inside a line too, because UPCommons' text often puts the header and the first problem on one line.
- **Markers are stricter than in titles:** "examen/prova/exam (de) final|parcial|control|quiz", "final/partial exam", "midterm", an ordinal before Parcial/Control/Quiz, a number after it, "reavaluació/reeval/resit" and bare "quiz". A bare "final" or "control" isn't enough. The ticket asked for explicit markers.
- **The Subject's own name is removed from the header before matching.** "Examen de Control Digital" is not a Quiz. This extends the title rule "an all-caps prefix is the Subject name", because headers write the name in any case. The name comes from the store, so the parser stays pure.
- **Several kinds in one header → `unknown`. The exception is Resit + Final, which is a Resit ("examen final de reavaluació").** The title parser uses precedence instead (quiz > partial), but the ticket asks headers to be conservative. The number is kept only when all the markers for that kind agree on it.
- **Solutions in a header need an explicit phrase ("amb solucions", "enunciat i solucions", "solucionari", or a line starting with "Solucions"), not the title's bare "solució".** Real ETSEIB headers say "…que porten a la solució" in their instructions.
- **"midterm" was added to the shared Partial vocabulary (`PARTIAL_WORDS`), so titles accept it too.** The real open-access ELECTROTÈCNIA Partial's header says "Midterm exam". No seed title contains it: re-parsing all 7,698 titles gives 0 changed kinds, so the seed stays valid without a rebuild.
- **Text-derived kinds live in their own table, `exam_text_kinds`, beside `exam_contents`, not in `exams`.** It's not a metadata table, so it survives `SCHEMA_VERSION` bumps, and `SCHEMA_VERSION` stays 3. Every cached Exam gets a row, `unknown` and title-known ones included. Each text is then read once, and the maintainer report can compare text against title. Rejected: columns on `exams` (lost on every metadata rebuild) and columns on `exam_contents` (that mixes downloaded data with derived data, and changing it would need a migration of the table that must never be rebuilt). (`src/store/schema.ts`)
- **Rows carry `parser_version` (`HEADER_PARSER_VERSION`).** The backfill re-reads rows that are missing or outdated, so improving the rules later reclassifies every cached Exam offline.
- **The backfill runs inside `Store.open`, then again at the end of `loadSeed` and of `addExams`. It reads only Exams present in `exams`.** After a metadata rebuild, `Store.open` runs before the seed is reloaded, and reading then would classify without the Subject name. With this order, `createColzes` needs no new call, and anything that opens the store (including `colzes kind-report`) sees a consistent state. It's local SQL plus a pure function, so no requests.
- **One `saveExamContent` transaction writes the text, its search row and its kind.** The same rule ticket 08 used for search. The FTS index holds only title and text, so text kinds don't touch it. It stays consistent with no change.
- **The merged kind is one SQL fragment, `MERGED_KIND_COLUMNS` (plus `TEXT_KIND_JOIN`), used by `listExams`, `searchExams`, `getExamKind` and `kindReport`.** Kind filters and `kind_counts` already worked on the row's `kind`, so they follow the merged kind for free. The rule: if the title names a kind, use the title's kind and sequence. Otherwise use the text's kind and sequence. `includes_solutions` is the title's, OR the text's when the title names no kind.
- **`kind_source`: `title` | `text` | `none`.** `none` covers both "not downloaded yet" and "downloaded, header silent". The ticket defines three values, and the agent's next step is the same in both cases (judge it itself, or download). `list_exams` and `search_exams` add it to each Exam. `get_exam` now also returns `kind`, `sequence`, `includes_solutions` and `kind_source`, read after the download, so a first read reports the fresh text kind. The fields are defined once as `KindFields` in `list-exams.ts`. (`src/tools/list-exams.ts`, `src/tools/get-exam.ts`)
- **`list_exams` and the `practice_exam` prompt quote "about 75%" (ETSEIB, by title) instead of "about half", explain `kind_source`, and name `sync_subject` as the way to classify more.** Supersedes: 2026-11 · Ticket 03's wording and 2026-11-28 · Ticket 11 ("The 75% `unknown` kind share is accepted"), for the descriptions.
- **New maintainer command, `colzes kind-report [--headers] [--json]`.** It opens the local store (which backfills), prints how downloaded Exams got their kind and how often text and title agree, and with `--headers` prints each header as parsed. It's offline, so the maintainer can measure real restricted Exams after `colzes login` and `sync_subject`, and nothing leaves the machine. Rejected: adding these counts to the `status` tool (the agent doesn't need them) and a separate script under `scripts/` (it would need its own build and data-dir handling). (`src/main.ts`, `Store.kindReport`)
- **Measurement: no restricted Exam was downloaded.** The 4 open-access ETSEIB Exams were downloaded live through `ExamReader` and the normal throttled client (about 16 content requests). The synthetic headers were built from all 7,698 seed titles in the 2 real header layouts, with misleading body text. The numbers are in the README and in the ticket's Comments. The share of the 5,778 kindless Exams that the text step classifies isn't measured, because it needs a login. (`README.md`)
- **Tests: `test/exam-kinds-from-text.test.ts` uses real kindless ETSEIB Exams (CONTROL subjects, TERMODINÀMICA, a FÍSICA I lab Exam) with synthetic PDFs from `withExamTexts`, read with a stub session.** The backfill test uses a new `support/` helper, `simulateStoreBeforeTextKinds`, which drops the table. It compares the traffic of a backfilling start with that of an ordinary start (the top-up), per category, and checks there is no content traffic. The rebuild test uses `simulateOlderStore`. Because the backfill would re-derive a lost kind anyway, that test checks the outcome and that no content is fetched. It can't tell "survived" from "re-read", and both are correct for the student. A mutation check confirmed that the backfill test fails without the backfill. (`test/support/harness.ts`, `test/fixtures/upcommons/contents.ts`)
