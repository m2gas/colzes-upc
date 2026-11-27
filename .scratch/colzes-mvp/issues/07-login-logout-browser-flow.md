# 07: `colzes login` / `logout` browser flow

**What to build:** A student runs `colzes login`; a browser window (Playwright) opens at UPCommons' login, they sign in through UPC's SSO (`login.upc.edu`, including two-factor), and the CLI captures the resulting UPCommons session token and stores it where ticket 06 reads it. Colzes never sees the password and does not capture the UPC SSO cookie (ADR 0001). `colzes logout` invalidates the session at UPCommons and removes the stored token.

**Blocked by:** 06

**Status:** ready-for-human

- [ ] `colzes login` opens a browser, waits for successful login, captures the UPCommons token, closes the browser.
- [ ] Only the UPCommons token is stored; no password, no SSO cookies.
- [ ] `colzes logout` logs out at UPCommons and deletes the token.
- [ ] Verified manually with a real UPC account (needs the maintainer's login and 2FA).
