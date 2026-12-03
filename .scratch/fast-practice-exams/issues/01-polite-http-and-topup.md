# 01: PoliteHttp interactive fast lane, priority queue & topUp abort/throttle

**Status:** resolved
**Blocked by:** none

**Problem:** `PoliteHttp` (`src/upcommons/client.ts`) serializes every request (1 in flight) with `lastFinish + 500 ms` spacing (~0.83 req/s → 9.5–22 s cold for 5 Exams) and puts background `topUp()` into the same FIFO queue ahead of interactive `get_exam` / `liveLookup` calls. `topUp` (`src/top-up.ts`) also omits `signal` on `client.searchExams` and runs unconditionally on every server start even when the index was topped up minutes ago.

## Acceptance Criteria

- [x] Export `RequestPriority = "interactive" | "auth" | "background"` and `RequestOptions = { priority?: RequestPriority; signal?: AbortSignal }` from `src/upcommons/client.ts`.
- [x] Replace `lastFinish + minIntervalMs` with `lastStart`-based pacing in `PoliteHttp`.
- [x] Add priority scheduling (`interactive > auth > background`) so interactive requests jump ahead of queued background requests.
- [x] Allow controlled interactive concurrency: `interactiveConcurrency` (default `2`) with `interactiveIntervalMs` (default `250`, capped by `minIntervalMs` when lower) start-to-start spacing for `"interactive"` requests, while `"background"` requests (`sync_subject`, `topUp`, `build-seed`, prefetch) stay strictly at **1 in-flight** and **≥ `minIntervalMs` (500 ms)** spacing (preserving `test/sync-subject.test.ts` and `test/get-exam.test.ts`).
- [x] Thread optional `options?: RequestOptions` through `UpcommonsClient` methods `searchExams`, `listFiles`, and `downloadBitstream` (all defaulting to `"background"` so existing callers stay backwards-compatible until callers explicitly opt into `"interactive"`; keep `renewSession`/`sessionStatus`/`logout` on `"auth"`). Honor `signal` while waiting in the queue too.
- [x] In `src/top-up.ts`, pass `{ signal: options.signal, priority: "background" }` to `client.searchExams`, and support optional `minAgeMs?: number` (default `0` so direct calls/existing tests always run; skips when `last_sync_at` is fresher than `minAgeMs` if configured).
- [x] Add unit tests in `test/polite-http.test.ts` covering priority ordering, interactive concurrency = 2 with `lastStart` pacing, background staying serialized at `minIntervalMs`, queue abort, and `topUp` signal abort / `minAgeMs` skip (use generous post-finish timing margins so tests never flake under parallel Vitest load).
- [x] Append a decision-log entry to `docs/decision-log.md` and run `npm run typecheck && npm test`.

## Comments

- Implemented `PoliteHttp` priority lanes (`interactive > auth > background`), interactive concurrency (`interactiveConcurrency = 2`, `interactiveIntervalMs = 250` capped by `minIntervalMs`, `lastStart` pacing), serialized `background`/`auth` lanes anchored on `Math.max(lastStart, lastFinish) + minIntervalMs` so cold-start TCP/undici setup never compresses server-observed background gaps below 500 ms, and immediate queue/timer abort handling in `src/upcommons/client.ts`.
- Threaded `options?: RequestOptions` through `searchExams`, `listFiles`, and `downloadBitstream` (defaulting to `"background"`) and routed `renewSession`, `sessionStatus`, `logout`, and `fetchCsrf` through `"auth"`.
- Added `TopUpOptions.minAgeMs` (default `0`) and passed `{ signal, priority: "background" }` to `client.searchExams` in `src/top-up.ts`.
- Added unit tests in `test/polite-http.test.ts` and verified with `npm run typecheck && npm run build && npm test` (24 files / 243 tests passing).
