# Spec: Colzes MVP — ETSEIB Exams for AI agents

Status: ready-for-agent

## Problem Statement

A UPC student preparing for a Subject wants to practise with real past Exams. UPCommons holds about 40,900 of them (7,698 for ETSEIB), but finding the right ones means logging in, clicking through School → Degree Plan → Subject, and downloading PDFs one at a time. Then, to get help from an AI agent, the student has to drag those PDFs into a chat by hand. The agent can't search the collection, doesn't know which Exams exist, and can't tell a Final from a Partial or a Resit. Building a good Practice Exam ("like the last five years of Física I finals, focused on kinematics") is tedious enough that most students don't do it.

On top of that, almost every Exam is restricted to the UPC community and marked "Tots els drets reservats", so the obvious fix — a public service with all the Exams — isn't allowed.

## Solution

Colzes is an unofficial, student-made MCP server that runs on the student's own machine. Their AI agent (Claude, Cursor, Codex…) connects to it and can:

- find Subjects by name, acronym or code, and see which Degree Plans and Schools they belong to;
- list a Subject's Exams with year, kind (Final, Partial, Resit, Quiz), language and whether solutions are included;
- search Exam content by keyword;
- read an Exam's text, or view the original PDF when it has diagrams or formulas.

The agent then composes the Practice Exam itself, guided by a prompt template Colzes ships. Metadata (public, CC0) comes pre-built with the package and stays fresh by fetching only new Exams. Exam content is downloaded on demand with the student's own UPCommons session — the student logs in once in a browser window (including UPC's two-factor step), and Colzes never sees their password. Nothing restricted ever leaves the student's machine.

The MVP covers ETSEIB; nothing is specific to ETSEIB beyond the configured scope.

## User Stories

### Setup and login

1. As a student, I want to install Colzes with a single `npx` command, so that I don't need to clone or build anything.
2. As a student, I want to add Colzes to my agent with a few lines of standard MCP configuration, so that it works in Claude Desktop, Claude Code, Cursor and other MCP clients.
3. As a student, I want to run `colzes login` and sign in through UPC's usual login page in a browser window, so that I can use my normal account and two-factor authentication.
4. As a student, I want Colzes to never ask for or store my UPC password, so that a bug or leak in Colzes can't expose my whole UPC account.
5. As a student, I want my session to stay valid while I'm studying, so that I'm not interrupted every 30 minutes.
6. As a student, I want a clear message telling me to run `colzes login` again when my session has expired, so that I know exactly what to do.
7. As a student, I want to log out with `colzes logout`, so that I can remove my session from the machine.
8. As a student, I want the README to state clearly that Colzes is unofficial and not affiliated with UPC, so that I'm not misled about who runs it.

### Finding Subjects

9. As a student, I want to find a Subject by its name, so that I don't need to know its code.
10. As a student, I want to find a Subject by its common acronym, so that "EDA" or "TMOC"-style names work.
11. As a student, I want to find a Subject by its official code, so that I get exactly the one I mean.
12. As a student, I want name search to ignore accents and case, so that "fisica i" finds "FÍSICA I".
13. As a student, I want each Subject result to show its code, the Degree Plans and Schools it's tagged with, and how many Exams it has, so that my agent can tell similar Subjects apart.
14. As a student whose Subject changed code between plans, I want a name search to return every matching Subject separately, so that my agent can ask me whether I want older plans' Exams too.
15. As a student, I want to filter Subjects by School or Degree Plan, so that "Matemàtiques I" in my degree isn't confused with one in another degree.
16. As a student, I want my agent to list the Degree Plans available, so that it can match "I'm in GETI 2022" to the exact Degree Plan name.

### Listing and filtering Exams

17. As a student, I want to list all Exams for a Subject, so that I can see what's available before reading any.
18. As a student, I want to filter Exams by year range, so that I can focus on recent years.
19. As a student, I want to filter Exams by kind (Final, Partial, Resit, Quiz), so that I can prepare for the kind of Exam I'm about to sit.
20. As a student, I want Partials to carry their number when the title gives one, so that I can ask for "Partial 2" specifically.
21. As a student, I want to filter Exams by language, so that I can practise in the language my Exam will be in.
22. As a student, I want to know when an Exam includes solutions, so that my agent can check my answers against them.
23. As a student, I want each Exam's original title shown alongside the parsed fields, so that I can judge it myself when parsing failed.
24. As a student, I want my agent to know that about half of Exams have an unknown kind, so that filtering by "Final" doesn't silently hide real Finals.
25. As a student, I want each Exam to include a link to its UPCommons page, so that I can open it myself.

### Reading Exams

26. As a student, I want my agent to read an Exam's text, so that it can build questions from it.
27. As a student, I want Colzes to use UPCommons' own extracted text when available, so that reading is fast and doesn't depend on our extraction.
28. As a student, I want Colzes to extract the text itself when UPCommons has none, so that I still get content.
29. As a student, I want my agent to be able to view the original PDF, so that diagrams, circuits and formulas aren't lost.
30. As a student, I want an Exam to be downloaded only the first time it's read, so that repeat reads are instant and UPCommons isn't hit again.
31. As a student, I want to pre-download all Exams of one Subject, so that I can study offline.
32. As a student, I want keyword search across Exam text and titles, so that I can find Exams that cover a topic.
33. As a student, I want my agent to search in Catalan, Spanish and English, so that a topic is found whichever language the Exam is in.

### Without a session

34. As a student who isn't logged in, I want Subject search and Exam listing to keep working, so that I can explore before logging in.
35. As a student who isn't logged in, I want reading a restricted Exam to fail with a clear "run `colzes login`" message, so that my agent can tell me what to do.
36. As a student who isn't logged in, I want open-access Exams to remain readable, so that the few public ones always work.
37. As a student, I want my agent to check whether I'm logged in and how fresh the index is, so that it can warn me before a read fails.

### Composing Practice Exams

38. As a student, I want my agent to offer a "Practice Exam" prompt where I choose Subject, topics, length and whether to include solutions, so that I get a consistent result in any agent.
39. As a student, I want the Practice Exam to cite which Exams each question was based on, so that I can go back to the originals.
40. As a student, I want my agent to compose the Practice Exam itself, so that Colzes needs no AI API keys of its own.

### Freshness and politeness

41. As a student, I want Colzes to work immediately after install without a long first sync, so that I can start right away.
42. As a student, I want new Exams published after the package was built to appear automatically, so that I don't wait for a new release.
43. As a student, I want Colzes to limit its traffic to UPCommons, so that my account isn't flagged and UPC's servers aren't burdened.
44. As a student, I want my local data stored in my user's standard data folder, so that I can find or delete it.

### Maintainer

45. As the maintainer, I want one command that builds the metadata seed from UPCommons' public API, so that I can refresh it before a release.
46. As the maintainer, I want the seed to be a reviewable text file in the repo, so that I can see what changed between builds in git diffs.
47. As the maintainer, I want the seed builder to remove duplicate Exams that appear in several collections, so that counts are correct.
48. As the maintainer, I want title parsing to be checked against real ETSEIB titles, so that regressions show up in tests.
49. As the maintainer, I want the School scope to be configuration rather than code, so that adding another School is just a seed rebuild.

## Implementation Decisions

- **Shape**: a local stdio MCP server written in TypeScript on the official MCP SDK, published to npm as `colzes` and run via `npx`. Same package provides the `colzes login` / `colzes logout` CLI. No hosted variant in the MVP (ADR 0001).
- **The server never generates content** (ADR 0002). It ships one MCP prompt, "practice exam", taking Subject, topics, length and solutions yes/no; it instructs the agent which tools to use, to search in Catalan/Spanish/English, and to cite the source Exams.
- **Modules**:
  - *UPCommons client* — the only module that talks to UPCommons: discover/search over the exams community, item metadata, bundles/bitstreams, the TEXT bundle, PDF download, CSRF handling, session token use and renewal. Enforces throttling (about 2 requests/second), a descriptive user-agent, and backoff on errors. Narrow interface so it can be swapped for a stub in tests and later for a hosted variant.
  - *Title parser* — pure function from an Exam title to kind (`final` | `partial` | `resit` | `quiz` | `unknown`), optional sequence number, and an "includes solutions" flag. Recognises the variants seen in real data (e.g. "Examen final", "Examen parcial 1", "Examen Parcial - 2", "reavaluació"/"Reava", "Control", "Quiz", "enunciat i solucions"). "Control" maps to `quiz`. Unparseable titles yield `unknown`; the original title is always kept. No plan-semester or calendar-term parsing.
  - *Seed builder* — maintainer command that harvests the configured School scope from the public API, normalises records (Subject name and code split from "NAME - CODE", Degree Plans, Schools, issue date → year, language, access status, parsed title fields), dedupes by Exam id, and writes the seed as a SQL text file shipped in the package.
  - *Local store* — SQLite with FTS5 in the per-user data directory. Loads the seed on first run; records the newest issue/modified date; on each start, tops up with Exams newer than that from the public API. Holds metadata, cached Exam text and the FTS index. Downloaded PDFs are stored as files next to it.
  - *Session* — `colzes login` opens a browser window (Playwright) at UPCommons' login, the student authenticates with UPC SSO (Keycloak, `login.upc.edu`, including 2FA), and the CLI reads the UPCommons session token from the resulting session. The token is stored locally with user-only permissions (OS keychain where available). The server renews it before expiry (tokens last 30 minutes; renewal was verified to issue a fresh 30-minute token). Expired/missing session → restricted reads fail with a login instruction. The UPC SSO cookie is **not** captured (deferred; see ADR 0001).
  - *MCP server* — registers the tools, the prompt, and Exam PDFs as resources.
- **Tool contracts** (all return structured data; descriptions written for the agent):
  - `find_subjects(query, school?, degree_plan?)` → Subjects with code, name, Degree Plans, Schools, Exam count. Matches name (accent/case-insensitive), acronym, or code. No automatic grouping of Subjects across plans.
  - `list_degree_plans(school?)` → Degree Plan names with Exam counts.
  - `list_exams(subject_code, year_from?, year_to?, kind?, language?)` → Exams with id, original title, year, kind, sequence, includes-solutions, language, access (open/restricted), UPCommons link, cached yes/no. Description warns that many Exams have kind `unknown`.
  - `search_exams(query, subject_code?, year_from?, year_to?, kind?, language?)` → matching Exams with a snippet; searches titles plus cached text.
  - `get_exam(exam_id)` → downloads if not cached; returns text (UPCommons TEXT bundle first, own PDF extraction as fallback) and the resource URI of the PDF.
  - `sync_subject(subject_code)` → downloads and caches every Exam of one Subject, throttled; reports counts.
  - `status()` → logged in yes/no and session expiry, index freshness, number of Exams indexed and cached.
- **Domain rules**: a Subject is identified by its official code; an Exam belongs to exactly one Subject and to one or more Degree Plans and Schools (many-to-many). Year comes from the issue date (present on ~99% of Exams); the structured academic year/term fields are too sparse (~10%) to rely on.
- **Scope**: ETSEIB only for the MVP, set by configuration (School identifiers), never hardcoded in logic.

## Testing Decisions

- **One seam: the MCP boundary.** Tests drive the real server through an in-memory MCP client, calling tools and the prompt exactly as an agent would, and assert only on tool results — never on internal functions, the SQL schema, or file layout.
- **One fake: UPCommons.** An HTTP stub stands in for UPCommons, serving recorded fixtures of real public ETSEIB metadata (including the messy titles sampled during design), a sample PDF with and without a TEXT bundle, CSRF behaviour, a valid/expired session token, token renewal, and 401 for restricted content without a session.
- **What's covered through that seam**: Subject search by name/acronym/code and accent-insensitivity; filters by year, kind, language; title parsing (asserted via `list_exams` results over the recorded titles); the seed load and incremental top-up; on-demand download and caching (second read makes no HTTP call); TEXT-bundle-first with extraction fallback; logged-out behaviour; throttling.
- **Seed builder** is exercised against the same stub and its output loaded by the server under test.
- **Browser login** (`colzes login`) is verified manually; automated tests start with a token already stored.
- A good test describes student-visible behaviour ("listing Finals for 240016 returns only Finals and says how many are unknown"), not implementation.
- No prior art exists in the repo (it is empty); these tests establish the pattern.

## Out of Scope

- Any hosted/remote server, Google sign-in, or central PDF storage (ADR 0001) — until UPC authorizes it.
- Generating, grading or checking answers in the server (ADR 0002).
- Schools other than ETSEIB (only a seed rebuild once the MVP works).
- Capturing the UPC SSO cookie for silent re-login.
- OCR for scanned PDFs (revisit if TEXT bundles turn out to be empty).
- Grouping the same course across Degree Plan versions, plan-semester data, calendar-term filters.
- Server-side translation or semantic/vector search.

## Further Notes

- **Legal posture**: the README must say Colzes is unofficial, stores nothing restricted outside the student's machine, and never handles passwords. A proposal to UPC's library (bibliotecnica.upc.edu) for a hosted, Google-gated version is a separate, parallel track.
- **Verified during design (spike, 2026-11-27)**: UPCommons is DSpace 8.2; restricted bitstreams return 401 anonymously; password login rejects UPC accounts; UPC users authenticate via OIDC at `login.upc.edu`; a browser session token authenticates the REST API, downloads restricted PDFs, lasts 30 minutes and renews via the login endpoint.
- **Unverified**: whether ETSEIB PDFs are text or scans; the exact token-capture mechanics with Playwright; whether the `ip` authentication method grants access from the UPC VPN.
- **Data facts**: ETSEIB 7,698 Exams (4 open access); languages Catalan 55%, Spanish 38%, English 7%; collection counts overlap because an Exam can be tagged with several Degree Plans.
