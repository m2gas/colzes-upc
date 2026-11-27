# 06: Session: restricted reads + renewal

**What to build:** With a stored UPCommons session token, `get_exam` works for restricted Exams. The server renews the token before its 30-minute expiry while running (renewal verified in the design spike: POST to the login endpoint with the current token returns a fresh 30-minute token). Without a valid session, restricted reads fail with a clear message telling the student to run `colzes login`, while search, listing and open-access reads keep working. `status()` gains logged-in and session-expiry fields. Tests start with a token already stored; capturing it via the browser is ticket 07.

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] Restricted `get_exam` succeeds with a valid stored token (stub returns 401 without one).
- [ ] Token renewed before expiry, including CSRF handling.
- [ ] Missing/expired session → actionable "run `colzes login`" error; other tools unaffected.
- [ ] `status()` reports logged in yes/no and expiry.
- [ ] Token stored with user-only permissions (OS keychain where available); never logged.
