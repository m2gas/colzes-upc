# Tests

One seam, one fake (see the spec's Testing Decisions):

- **Seam: the MCP boundary.** Start the real server with `startColzes()` and call
  tools through the in-memory MCP client. Assert on tool results only, never on
  internal functions, the SQL schema or files.
- **Fake: UPCommons.** `useUpcommonsStub()` serves recorded real metadata from
  `fixtures/upcommons/` and records every request (`stub.requests`), so tests can
  assert on traffic ("the second read made no HTTP request", throttling).

```ts
const stub = await useUpcommonsStub();
const { seedPath } = await buildSeedFrom(stub);          // maintainer's seed builder
const colzes = await startColzes({ stub, seedPath });    // first run loads the seed
const { subjects } = await colzes.callTool("find_subjects", { query: "física" });
```

All helpers in `support/harness.ts` clean up after themselves via
`onTestFinished`. Clients default to `FAST_CLIENT` (no throttle gap); pass
`client: { minIntervalMs: undefined }` to get production throttling.

Extending:

- New UPCommons endpoint: add a route in `support/upcommons-stub.ts`, shaped like
  DSpace 8.2, plus any state/knobs it needs (`addExams`, `failNext` are examples).
- New stub data: append recorded items to `fixtures/upcommons/exams.json`.
- Exam content (bundles, PDFs, TEXT files): `fixtures/upcommons/contents.ts`.
  PDFs are synthetic (`syntheticPdf(lines)`), so a test knows the exact text our
  extraction should find. Pass `useUpcommonsStub({ contents })` to vary it (e.g.
  drop the TEXT bundle); restricted files answer 401.
- Later run on the same machine: `startColzes({ stub, dataDir: earlier.dataDir })`.
- Every start runs the incremental top-up (one or more `discover/search/objects`
  requests with `sort=dc.date.accessioned,DESC`). `startColzes` waits for it, so
  the index and `stub.requests` are settled when it returns; pass
  `waitForTopUp: false` to observe it running. Count your own traffic from
  `stub.requests.length` after `startColzes`, not from zero.
- `test/stdio.test.ts` runs the built `dist/cli.js`; `npm test` builds first
  (vitest global setup).
