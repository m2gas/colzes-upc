# 07: `colzes login` / `logout` browser flow

**What to build:** A student runs `colzes login`; a browser window (Playwright) opens at UPCommons' login, they sign in through UPC's SSO (`login.upc.edu`, including two-factor), and the CLI captures the resulting UPCommons session token and stores it where ticket 06 reads it. Colzes never sees the password and does not capture the UPC SSO cookie (ADR 0001). `colzes logout` invalidates the session at UPCommons and removes the stored token.

**Blocked by:** 06

**Status:** ready-for-human

- [ ] `colzes login` opens a browser, waits for successful login, captures the UPCommons token, closes the browser.
- [ ] Only the UPCommons token is stored; no password, no SSO cookies.
- [ ] `colzes logout` logs out at UPCommons and deletes the token.
- [ ] Verified manually with a real UPC account (needs the maintainer's login and 2FA).

## Comments

Built on `ticket/07-login`. Everything except the real browser is covered by `test/login.test.ts` (fake browser + UPCommons stub). The last box needs the maintainer's UPC account and two-factor.

**What was built**

- `colzes login` (`src/session/login.ts`, `src/session/playwright-browser.ts`): opens a fresh browser (temporary profile, deleted on close) at `https://upcommons.upc.edu/login`, polls the UPCommons origin's `dsAuthInfo` cookie / local / session storage once a second for its `accessToken`, checks it with `GET authn/status`, stores it with ticket 06's `writeSessionToken`, and closes the browser. It gives up after 10 minutes, or as soon as the student closes the window.
- `colzes logout`: `POST authn/logout` with the bearer token and CSRF, then `deleteSessionToken`. The token is deleted even if UPCommons can't be reached (the command then says so and exits 1).
- Browser: `playwright-core` (no bundled browser). It tries `COLZES_BROWSER` (an executable path), then the installed Chrome, then Edge, then a Chromium from `npx playwright install chromium`.
- *Superseded on `fix/login-browsers`:* no browser library any more. The student's own Chrome, Brave or Firefox (default browser first, else Chrome, Brave, Firefox, then Edge/Chromium), Chromium-family over CDP on a pipe and Firefox over WebDriver BiDi (`src/session/browser/`). `COLZES_BROWSER` takes `chrome`, `brave`, `firefox` or a path. See the comment at the end.

**Manual check (maintainer)**

Use a throwaway data dir so your normal one is untouched. From the repo root on this branch:

1. Build and prepare:
   ```sh
   npm ci && npm run build
   export COLZES_DATA_DIR="$(mktemp -d)"
   ls "$COLZES_DATA_DIR"                       # empty
   ls -d /tmp/colzes-login-* ~/snap/*/common/colzes-login-* 2>/dev/null   # note what is there (probably nothing)
   ```
   If the package has no `seed/` yet (ticket 11), build one: `node dist/cli.js build-seed --out "$COLZES_DATA_DIR/../colzes-seed.sql"` and `export COLZES_SEED_PATH="$COLZES_DATA_DIR/../colzes-seed.sql"`.
2. Check status before login:
   ```sh
   npx @modelcontextprotocol/inspector --cli node dist/cli.js --method tools/call --tool-name status
   ```
   Expect `session.logged_in: false` and a message telling you to run `colzes login`.
3. Pick a restricted Exam, e.g. from FÍSICA I:
   ```sh
   npx @modelcontextprotocol/inspector --cli node dist/cli.js --method tools/call --tool-name list_exams --tool-arg subject_code=240016
   ```
   Copy the `id` of an Exam with `"access": "restricted"` (call it `EXAM_ID`). `get_exam` on it should now fail with "restricted to the UPC community … colzes login":
   ```sh
   npx @modelcontextprotocol/inspector --cli node dist/cli.js --method tools/call --tool-name get_exam --tool-arg exam_id=EXAM_ID
   ```
4. Log in, once with each browser you have (Brave and Firefox on the maintainer's machine; run `logout` from step 8 in between): `COLZES_BROWSER=brave node dist/cli.js login`, then `COLZES_BROWSER=firefox node dist/cli.js login`. Without `COLZES_BROWSER` it uses your default browser.
   - The terminal says which browser it uses (`Using Brave (/usr/bin/brave-browser)…`, `Using Firefox (/snap/bin/firefox)…`), and a window opens at UPCommons' login page. Your everyday Brave/Firefox can stay open; it's a separate instance.
   - The window is a clean profile: you are not signed in to anything, and it has no bookmarks or extensions. Firefox may show a striped address bar / robot icon: that's the remote-control indicator.
   - Choose the UPC sign-in, sign in at `login.upc.edu` with your password and two-factor. Colzes types nothing into that form.
   - Once UPCommons shows you signed in, the window closes by itself within a couple of seconds, and the terminal prints `Logged in to UPCommons. The session is valid until <time>…`. **Check that no token (a long `eyJ…` string) appears anywhere in the terminal output.**
5. Check what was stored:
   ```sh
   ls -l "$COLZES_DATA_DIR"                    # session.json, -rw------- (plus store files if step 2 ran)
   node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1]))))' "$COLZES_DATA_DIR/session.json"
                                               # [ 'token', 'saved_at' ] and nothing else
   ls -d /tmp/colzes-login-* ~/snap/*/common/colzes-login-* 2>/dev/null   # nothing new: the temporary profile is gone
   ```
6. Use the session:
   - `status` (command from step 2): `session.logged_in: true`, `expires_at` about 30 minutes from now.
   - `get_exam` with `EXAM_ID` (command from step 3): returns the Exam's text.
7. Keep a copy of the token file to prove the logout really ends the session at UPCommons: `cp "$COLZES_DATA_DIR/session.json" /tmp/colzes-old-session.json`.
8. Log out: `node dist/cli.js logout`. Expect `Logged out of UPCommons and deleted the stored session.` and exit code 0 (`echo $?`). `ls "$COLZES_DATA_DIR"` shows no `session.json`. `status` shows `logged_in: false`.
9. Restore the old token and check UPCommons refuses it:
   ```sh
   cp /tmp/colzes-old-session.json "$COLZES_DATA_DIR/session.json" && chmod 600 "$COLZES_DATA_DIR/session.json"
   ```
   Run `get_exam` with `EXAM_ID` again. It must fail ("no longer accepts the stored session"). If it still returns text, DSpace's logout didn't invalidate the token: report it here. Then clean up: `node dist/cli.js logout; rm -rf "$COLZES_DATA_DIR" /tmp/colzes-old-session.json`.
10. Optional: run `node dist/cli.js login` and close the window without signing in. The terminal should say the window was closed before the login finished, with exit code 1.

If a step fails, note the step and the terminal output here (minus any token), and set Status back to `needs-info`. If everything passes, tick the last box and set Status to `done`.

**Already checked without UPC:** the real Playwright window against a local page that writes `dsAuthInfo` the way DSpace Angular does, with a Chromium from `npx playwright install chromium` (no Chrome or Edge on the build machine, so the fallback chain ran too). The token was captured from the cookie and from localStorage, closing the tab ended the login with the "window was closed" error, a bad `COLZES_BROWSER` gave a clear error, and after each run (Ctrl-C included) no temp directory or browser process was left. Not checked: launching the real Chrome / Edge channels.

**Things only the real check can confirm** (taken from the spike, never exercised end to end): that `/login` is the right entry page, that the `dsAuthInfo` `accessToken` works as a bearer token, that `authn/status` reports it as authenticated, and that `authn/logout` with CSRF answers 2xx and invalidates the token.

**For ticket 11 (README):** document `colzes login` / `colzes logout`, that a Chrome or Edge install is needed (or `COLZES_BROWSER`, or `npx playwright install chromium`), and that the password goes only to `login.upc.edu`.

**`fix/login-browsers` (2026-11-28): Brave and Firefox.** The maintainer has only Brave and Firefox, so the Playwright adapter (Chrome/Edge channels only) couldn't find a browser. `playwright-core` is gone; `src/session/browser/` detects Chrome, Brave and Firefox (plus Edge, Chromium) on Linux/macOS/Windows, including snap and flatpak, and drives Chromium-family browsers over CDP on a pipe and Firefox over WebDriver BiDi. The manual check above now uses Brave and Firefox.

Smoke-checked on the maintainer's machine (Ubuntu, Brave 157 `.deb`, Firefox 153 snap), headless, no credentials, through the real `login()` with a 10 s timeout:
- `https://upcommons.upc.edu/login` loaded in both (title "UPCommons :: Iniciar sessió", after UPCommons' bot challenge redirect); polling ran about once a second and found no token; `login()` ended with "No UPCommons login within 10 seconds"; the temporary profile (`/tmp/colzes-login-*` for Brave, `~/snap/firefox/common/colzes-login-*` for the snap Firefox) was deleted and no browser process was left. The maintainer's own Brave was running at the time and wasn't touched.
- Against a local page that writes a dummy `dsAuthInfo` like DSpace Angular: captured from the cookie and from localStorage in both browsers; another cookie on the same page was not stored.
- Ctrl-C (SIGINT) during the login: exit 130, profile deleted, no browser left, in both.
- UPCommons answers 502 to the `HeadlessChrome` user agent, so the (smoke-check-only) headless mode sends the normal user agent. A visible window is unaffected.
- Not checked: Chrome, Edge, macOS, Windows, flatpak (none available here); a real UPC sign-in.
