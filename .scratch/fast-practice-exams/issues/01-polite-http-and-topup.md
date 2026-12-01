# 01: PoliteHttp interactive fast lane, priority queue & topUp abort/throttle

**Status:** ready-for-agent
**Blocked by:** none

**Problem:** `PoliteHttp` (`src/upcommons/client.ts`) serializes every request (1 in flight) with `lastFinish + 500 ms` spacing (~0.83 req/s → 9.5–22 s cold for 5 Exams) and puts background `topUp()` into the same FIFO queue ahead of interactive `get_exam` / `liveLookup` calls. `topUp` (`src/top-up.ts`) also omits `signal` on `client.searchExams` and runs unconditionally on every server start even when the index was topped up minutes ago.

## Acceptance Criteria

- [ ] Export `RequestPriority = "interactive" | "auth" | "background"` and `RequestOptions = { priority?: RequestPriority; signal?: AbortSignal }` from `src/upcommons/client.ts`.
- [ ] Replace `lastFinish + minIntervalMs` with `lastStart`-based pacing in `PoliteHttp`.
- [ ] Add priority scheduling (`interactive > auth > background`) so interactive requests jump ahead of queued background requests.
- [ ] Allow controlled interactive concurrency: `interactiveConcurrency` (default `2`) with `interactiveIntervalMs` (default `250`, capped by `minIntervalMs` when lower) start-to-start spacing for `"interactive"` requests, while `"background"` requests (`sync_subject`, `topUp`, `build-seed`, prefetch) stay strictly at **1 in-flight** and **≥ `minIntervalMs` (500 ms)** spacing (preserving `test/sync-subject.test.ts` and `test/get-exam.test.ts`).
- [ ] Thread optional `options?: RequestOptions` through `UpcommonsClient` methods `searchExams`, `listFiles`, and `downloadBitstream` (all defaulting to `"background"` so existing callers stay backwards-compatible until callers explicitly opt into `"interactive"`; keep `renewSession`/`sessionStatus`/`logout` on `"auth"`). Honor `signal` while waiting in the queue too.
- [ ] In `src/top-up.ts`, pass `{ signal: options.signal, priority: "background" }` to `client.searchExams`, and support optional `minAgeMs?: number` (default `0` so direct calls/existing tests always run; skips when `last_sync_at` is fresher than `minAgeMs` if configured).
- [ ] Add unit tests in `test/polite-http.test.ts` covering priority ordering, interactive concurrency = 2 with `lastStart` pacing, background staying serialized at `minIntervalMs`, queue abort, and `topUp` signal abort / `minAgeMs` skip (use generous post-finish timing margins so tests never flake under parallel Vitest load).
- [ ] Append a decision-log entry to `docs/decision-log.md` and run `npm run typecheck && npm test`.

## Comments
