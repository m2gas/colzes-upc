# Local server with per-user UPC login

Almost all UPCommons Exams (40,642 of 40,904 across every UPC School; 7,694 of 7,698 when this was decided on the ETSEIB collection) are restricted to the UPC community and marked "Tots els drets reservats", so any central copy served to others is reproduction/distribution without authorization. We therefore ship a local (stdio) MCP server: each student signs in to UPCommons as themselves, and Exams are downloaded and cached only on their machine — the same access they already have in a browser. A hosted server is deferred until UPC authorizes it.

## How login works

UPC members can't use UPCommons' password login; they sign in through UPC's single sign-on (`login.upc.edu`, Keycloak/OIDC) with two-factor authentication, so the CLI can't script the login. Instead `colzes login` opens a browser window, the student signs in there (including 2FA), and the CLI captures the resulting UPCommons session token. **Colzes never sees the student's password.** The token lasts 30 minutes and the server renews it while running (verified); after a longer break the student runs `colzes login` again.

## Considered Options

- **Hosted server holding users' UPC passwords**: rejected; it would store credentials that also unlock intranet and email, and would tempt central caching (redistribution).
- **Hosted server with Google sign-in gated to `@estudiantat.upc.edu` / `@upc.edu`**: verifies UPC membership without storing passwords, but UPCommons does not accept Google login, so the server would need its own harvested copy of the PDFs — still unauthorized reproduction. Kept as the proposal to bring to UPC; it becomes viable only with their approval.
- **Hosted, metadata and open-access Exams only**: legal today, but the agent cannot read the restricted Exams, so it cannot build Practice Exams from them.
- **Scripted username/password login**: impossible; UPCommons' password method rejects UPC accounts and the SSO requires 2FA.
- **Keeping the UPC SSO session cookie for silent re-login**: deferred. It would avoid repeat logins, but that cookie unlocks every UPC service, not just UPCommons; revisit once we know how long UPC SSO sessions last.

## Consequences

The search/index/tool layer must not depend on how content is fetched, so a future hosted variant only swaps authentication and content access. Search and listing work without a session; only reading Exam content needs one.
