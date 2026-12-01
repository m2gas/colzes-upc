# 03: MCP login tool, npx login wording & longer session runway

**Status:** ready-for-agent
**Blocked by:** none

**Problem:** UPCommons tokens expire after 30 minutes. There is no MCP `login` tool, so students in Claude Desktop/Cursor must leave chat, open a terminal, and run `colzes login` — which itself fails (`command not found`) because the README instructs `npx`-only usage. Renewal waits until 5 min before expiry (leaving as little as 5 min runway when the client closes), login polling runs every 1000 ms, and `Session` checks `session.json` only once every 60 s when idle.

## Acceptance Criteria

- [ ] In `src/session/session.ts`:
  - Change default `renewBeforeMs` from `5 * 60_000` to `15 * 60_000`.
  - Update `LOGIN` guidance to recommend the `login` tool or `npx colzes login` (keep the substring `colzes login` so existing tests stay green).
  - Watch `session.json`'s directory (best-effort unref'd `fs.watch`, cleaned up in `stop()`, ignoring watch errors) so external logins/logouts are detected in <200 ms; add `Session.onLogin(fn)` hook firing on non-active → active transitions.
- [ ] In `src/session/login.ts`:
  - Reduce default `pollMs` from `1000` to `250` ms.
  - Update CLI instructions from `colzes login` to `npx colzes login`.
  - Export `runInteractiveLogin(dataDir, options?): Promise<LoginToolResult>` wrapping `login()` + `localLoginBrowser()` with structured `{ logged_in, expires_at, message }` result (strictly ADR 0001 compliant: throwaway profile, no saved password or SSO cookie). **Important:** lazy-import `./browser/index.js` inside `runInteractiveLogin()` (never a top-level static import!) to avoid a circular ESM initialization error with `src/session/browser/auth-state.ts` importing `AUTH_INFO_KEY` from `login.ts`.
- [ ] Add `LoginToolResult` and optional `login?: () => Promise<LoginToolResult>` to `ToolContext` (`src/tools/context.ts`), and create `src/tools/login.ts` exporting `registerLogin: RegisterTool`:
  - Tool name: `login`, `inputSchema: { force?: boolean }`, `outputSchema: { logged_in, already_logged_in, expires_at, message }`.
  - If already logged in and `!force`, returns immediately without opening a browser.
  - Otherwise invokes `ctx.login()`, refreshes `session`, and returns the new status.
  - On headless/missing browser, returns `logged_in: false` with a clear `npx colzes login` fallback message (never crashes).
- [ ] Add unit/integration tests in `test/login-tool.test.ts` (testing `login` tool via injectable runner, already-logged-in short-circuit, headless fallback, `renewBeforeMs: 15 min`, `fs.watch`/`onLogin`, and `pollMs: 250 ms`).
- [ ] Append a decision-log entry to `docs/decision-log.md` and run `npm run typecheck && npm run build && npm test`.

## Comments
