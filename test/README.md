# Tests

One seam, one fake (see the spec's Testing Decisions):

- **Seam: the MCP boundary.** Start the real server with `startColzes()` and call
  tools through the in-memory MCP client. Assert on tool results only, never on
  internal functions, the SQL schema or files.
  Exception: helpers in `support/` may touch internals to set up a state the
  MCP boundary can't reach, such as an upgrade (`simulateOlderStore`). Test
  files never do.
- **Fake: UPCommons.** `useUpcommonsStub()` serves recorded real metadata from
  `fixtures/upcommons/` and records every request, tagged with a traffic
  category, so tests can assert on traffic ("the second read fetched no
  content", throttling).

```ts
const stub = await useUpcommonsStub();
const { seedPath } = await buildSeedFrom(stub);          // maintainer's seed builder
const colzes = await startColzes({ stub, seedPath });    // first run loads the seed
const { subjects } = await colzes.callTool("find_subjects", { query: "física" });
```

## Asserting on traffic

**Assert on the category you mean, never on the total request count.** Every
start of the server runs the incremental top-up, which talks to UPCommons on its
own, and a stored session is renewed in the background (`auth`). A test
that counts all requests breaks whenever unrelated traffic is added.

The stub tags each recorded request with a `category`, decided by the route it
hits (`ROUTES` in `support/upcommons-stub.ts`, the only place that knows URL
paths):

| Category   | What it is                                                         |
| ---------- | ------------------------------------------------------------------ |
| `discover` | Exam metadata searches: the seed builder, the start-up top-up and `find_subjects`' live lookup |
| `content`  | An Exam's bundles, file listings and downloads (PDF, TEXT)         |
| `auth`     | Session renewal, status, logout and CSRF (`authn/…`, `security/csrf`) |
| `unknown`  | Paths the stub has no route for (answered 404)                     |

```ts
// "served from the local cache": no content was fetched
const before = stub.requestsOf("content").length;
await colzes.callTool("get_exam", { exam_id });
expect(stub.requestsOf("content")).toHaveLength(before);

// "the top-up asked for …": the discover requests made by this start
const before = stub.requestsOf("discover").length;
await startColzes({ stub, dataDir });
const topUp = stub.requestsOf("discover").slice(before);
```

`stub.requests` (everything, in order) is for properties of every request, such
as the user-agent, not for counting. Don't filter by URL path in a test; if a
test needs a distinction the categories don't make, add a category in the stub.

`startColzes` waits for the top-up by default (`waitForTopUp`), so its
`discover` traffic is settled when it returns; it can't be turned off, because
the real server always runs it. Take a category's length as your baseline after
the steps you don't care about (seed build, earlier runs), then compare.

All helpers in `support/harness.ts` clean up after themselves via
`onTestFinished`. Clients default to `FAST_CLIENT` (no throttle gap); pass
`client: { minIntervalMs: undefined }` to get production throttling.

Extending:

- New UPCommons endpoint: add it to `ROUTES` in `support/upcommons-stub.ts` with
  its traffic `category`, shaped like DSpace 8.2, plus any state/knobs it needs
  (`addExams`, `failNext` are examples). A new kind of traffic gets a new
  category there, never a path filter in a test.
- New stub data: append recorded items to `fixtures/upcommons/exams.json`.
- Exam content (bundles, PDFs, TEXT files): `fixtures/upcommons/contents.ts`.
  PDFs are synthetic (`syntheticPdf(lines)`), so a test knows the exact text our
  extraction should find. Pass `useUpcommonsStub({ contents })` to vary it (e.g.
  drop the TEXT bundle); restricted files answer 401.
- A student who ran `colzes login`: `startColzes({ stub, sessionToken: stub.issueToken() })`
  stores a token in the data dir before start. `issueToken(lifetimeMs)` makes a
  DSpace-style JWT valid for 30 minutes by default (negative = already expired);
  restricted files answer 401 unless a live token is sent. `stub.revokeSessions()`
  makes UPCommons forget every token. `renewBeforeMs` shortens the renewal
  margin; `colzes.logs` holds the server's log lines (to check the token is never
  logged). Wait for background renewal with `vi.waitFor`, asserting on `status`
  or on `stub.requestsOf("auth")`.
- `colzes login` / `colzes logout` (`test/login.test.ts`): the browser is the
  one thing besides UPCommons that tests can't use for real, so `login()` takes
  a `LoginBrowser` and tests pass `fakeLoginBrowser(states)`, a scripted window
  that shows one page state per poll (`signedInState(token)` = the
  `dsAuthInfo` cookie the UPCommons web app writes; `null` = the student closed
  the window). `runLogin({ stub, browser })` and `runLogout(stub, dataDir)` run
  the commands against the stub; check their effect through `startColzes` on the
  same `dataDir`. The real browser drivers (`src/session/browser/`) are
  checked by hand (ticket 07). Which browser to open is a pure function of a
  `DetectSystem` and is tested directly with a fake filesystem/env
  (`test/browser-detection.test.ts`), the one test file that calls an internal
  function: the choice depends on the machine, not on anything the MCP boundary
  shows. It never launches a browser. "Only the token is stored" reads the data
  dir's files, the same exception ticket 06 made for the file mode.
- Exam kinds read from downloaded text (ticket 12): `withExamTexts({ [examId]: lines })`
  in `contents.ts` gives Exams a synthetic PDF with exactly those header lines.
  `simulateStoreBeforeTextKinds(dataDir)` makes a store look like one from
  before the feature (text cached, no kinds read from it), to test the offline
  backfill on start. Like `simulateOlderStore`, it's a `support/` helper that
  touches internals.
- Data dir privacy (ADR 0001): file modes can't be seen through MCP, so
  `test/data-dir-privacy.test.ts` reads them from disk with the helpers in
  `support/file-modes.ts`: `useUmask(0o002)` (restored after the test),
  `modesUnder(dir)` / `sharedEntries(dir)` (walk whatever is there, never
  following symlinks) and `loosenModes(dir)` (an install an older Colzes left
  0775/0664). Skipped on Windows, where POSIX modes don't apply.
- `find_subjects`' live lookup (ticket 14): the stub's `discover` route
  understands the `query` Colzes sends (`dc.audience.course:"<phrase>"`, joined
  with ` OR `; anything else answers 400) and treats the Exams community
  (`EXAMS_COMMUNITY`) as holding every Exam. `outsideSeedExams()` are real Exams
  from other Schools, which only that search finds. `stub.delayNext(count, ms)`
  makes UPCommons slow, and `startColzes({ liveLookup: { timeoutMs, cooldownMs, pageSize } })`
  shortens the lookup's limits. To check what's in the index without triggering
  a lookup, use `list_exams` (an unknown code is an error) or `status`.
- Title parser changes ("Recuperació" as a Resit, `test/recuperacio.test.ts`): `reparseSeedFile(seedPath)`
  runs `colzes reparse-seed` on a seed in place. `simulateSeedFromOlderTitleParser(seedPath)` returns a
  copy of a seed as the previous release wrote it (no `-- title-parser:` line, its "recuperació" Resits
  stored as `unknown`), to test that an install rebuilds from a re-parsed seed once.
  `simulateTextKindsFromOlderHeaderParser(dataDir)` marks cached texts' kinds as read by the previous
  `HEADER_PARSER_VERSION`. Both are `support/` helpers that touch internals (the seed's text, the store).
- Later run on the same machine: `startColzes({ stub, dataDir: earlier.dataDir })`.
- Every School (ticket 13): the shipped scope is the Exàmens community, `SCOPES.EXAMS`. The fixture
  loaders add it to every recorded Exam's `scopes`, so the stub serves all of them for it, as
  UPCommons does for a parent community. `ETSEIB_SCOPE` (the pre-13 config) stays the harness
  default. An upgrade from an ETSEIB-only install is two seeds built from the same stub, both
  reachable through the MCP boundary with no `support/` helper: start on the `ETSEIB_SCOPE`
  seed, then start the same `dataDir` with a `SCOPES.EXAMS` seed (`test/all-schools.test.ts`).
- Every start runs the incremental top-up (one or more `discover` requests with
  `sort=dc.date.accessioned,DESC`). `startColzes` waits for it, so the index and
  the stub's traffic are settled when it returns; pass `waitForTopUp: false` to
  observe it running.
- `test/stdio.test.ts` runs the built `dist/cli.js`; `npm test` builds first
  (vitest global setup).
- The student's default School and Degree Plan (ticket 15, `test/student-default.test.ts`): set it with
  `set_default`, as an agent would. A rebuild whose index lacks the stored names is two seeds with different
  scopes on one `dataDir`.
