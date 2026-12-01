# Fast, Low-Friction Practice Exams (~30 s target)

## Goal

Cut a Practice Exam petition from ~70–145 s (and 2–4 min on first use / expired session) down to **~20–28 s** to an open Practice Exam in the browser, while removing the highest-frequency user friction points across login, Subject disambiguation, downloads, and page delivery.

## Decisions Confirmed With Maintainer

1. **On-demand solutions by default**: `save_practice_exam` opens the Practice Exam with questions first (~18–26 s) so the student can start immediately. When the student asks for solutions, `add_practice_exam_solutions(exam_handle, ...)` atomically updates the session-owned `.html` file on disk (reloading preserves timer, current question, and Done checkboxes via `sessionStorage`). Passing explicit `solutions: "yes"` still supports inline solutions in one call. Narrowly amends [ADR 0003](../../docs/adr/0003-colzes-lays-out-practice-exams.md).
2. **`PoliteHttp` interactive fast lane**: `lastStart` pacing + priority lanes (`interactive > auth > background`), with **concurrency = 2 and 250 ms start-to-start** for interactive `get_exam` / `prepare_practice_exam` calls. Background workloads (`sync_subject`, `topUp`, speculative prefetch, `build-seed`) stay strictly at **1 in-flight / 500 ms**.
3. **MCP `login` tool**: opens the exact same [ADR 0001](../../docs/adr/0001-local-server-with-per-user-upc-login.md) zero-cookie browser login flow directly from chat (no terminal context-switch, no stored password or SSO cookie).

## Invariants

- Preserve ADR 0001 (local-only, per-user UPCommons login, no central storage or mass harvesting), ADR 0002 (agent composes Practice Exams; no server LLM), and ADR 0003 (Colzes renders HTML; updates restricted strictly to session-owned `exam_handle`s, never arbitrary paths).
- Keep all existing MCP tools backwards-compatible and keep existing test assertions green (except intentional updates explicitly listed in a ticket).
- Follow `GLOSSARY.md` terms (`Exam`, `Practice Exam`, `Subject`, `Degree Plan`, `School`, `Final`, `Partial`, `Resit`, `Quiz`).
- Keep RAM usage bounded: run ≤ 6 parallel workstreams at a time.

## Execution Order

- **Wave 1 (parallel, disjoint files):** `01`, `02`, `03`, `04`, `05`
- **Wave 2 (parallel, after Wave 1 green):** `06` (blocked by `01`, `02`, `03`, `04`, `05`), `07` (blocked by `03`, `04`, `06` — or run `07` right after `06` / in parallel once `prepare_practice_exam` and `add_practice_exam_solutions` signatures are locked in this spec).
