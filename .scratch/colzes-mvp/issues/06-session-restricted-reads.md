# 06: Session: restricted reads + renewal

**What to build:** With a stored UPCommons session token, `get_exam` works for restricted Exams. The server renews the token before its 30-minute expiry while running (renewal verified in the design spike: POST to the login endpoint with the current token returns a fresh 30-minute token). Without a valid session, restricted reads fail with a clear message telling the student to run `colzes login`, while search, listing and open-access reads keep working. `status()` gains logged-in and session-expiry fields. Tests start with a token already stored; capturing it via the browser is ticket 07.

**Blocked by:** 05

**Status:** done

- [x] Restricted `get_exam` succeeds with a valid stored token (stub returns 401 without one).
- [x] Token renewed before expiry, including CSRF handling.
- [x] Missing/expired session → actionable "run `colzes login`" error; other tools unaffected.
- [x] `status()` reports logged in yes/no and expiry.
- [x] Token stored with user-only permissions (OS keychain where available); never logged.
  (User-only file; the OS keychain is deferred, see the decision log.)

## Comments

Done on `ticket/06-session`. Notes for 07 and 09:

- **Where the token lives (for 07):** `<data dir>/session.json`, mode 0600, holding `{ token, saved_at }`. Use `writeSessionToken(dataDir, token)` and `deleteSessionToken(dataDir)` from `src/session/token-file.ts`; don't write the file by hand. The write is atomic (temp file + rename). Store only the UPCommons token: no password, no SSO cookies (ADR 0001).
- **Token shape:** 07 captures the DSpace JWT sent as `Authorization: Bearer`. Colzes reads its expiry from the JWT `exp` claim and doesn't check the signature. A token with no readable `exp` counts as "unreadable" and is never sent.
- **The server notices login and logout without a restart.** `Session` stats the file on every request and re-reads it when the mtime changes. With no usable token it also checks every minute. So `colzes login` and `colzes logout` can run while an MCP client keeps the server up.
- **`colzes logout` (07):** first invalidate the session at UPCommons, which DSpace does with POST `authn/logout` plus the bearer token and CSRF. `UpcommonsClient.renewSession` in `src/upcommons/client.ts` shows the CSRF dance (GET `security/csrf`, then send the `X-XSRF-TOKEN` header and cookie). Add `logout(token)` next to it, then `deleteSessionToken`. The stub has no `authn/logout` route yet. Add it to `ROUTES` as `auth` and make it revoke the token.
- **Renewal:** `Session.keepAlive` renews 5 minutes before expiry and saves the fresh token, so the next run starts with it. A 401 on renewal, or on any request that sent the token, marks the session "rejected" until a new login changes the file. The request is then asked once more without the token, so open-access reads and the top-up keep working. A transient failure (network, 5xx, 403 CSRF) retries a minute later.
- **For 09 (`sync_subject`):** `ExamReader` now takes a third argument, the `LoginAdvice` (`ctx.session`). A restricted Exam without a session fails with `ExamReadError` reason `needs_session`, and its message already includes the `colzes login` instruction. Before a sync, `ctx.session.status().logged_in` tells you whether to skip restricted Exams up front, and `.message` says why. `ExamRef.access` gives each Exam's `open`/`restricted` status.
- **Tests:** `startColzes({ sessionToken: stub.issueToken() })` and the rest are described in `test/README.md`.
