<img src="assets/icon.svg" width="64" height="64" alt="Colzes">

# Colzes

**Colzes is an unofficial, student-made MCP server that lets your AI agent search and read UPC past Exams from [UPCommons](https://upcommons.upc.edu), so it can build Practice Exams for your Subjects.**

It runs on your own computer. Your agent (Claude Code, Claude Desktop, Cursor or any other MCP client) connects to it and can:

- find a **Subject** by name, acronym or official code, and see which **Degree Plans** and **Schools** it belongs to;
- list a Subject's **Exams** with year, kind (**Final**, **Partial**, **Resit**, **Quiz**), language and whether solutions are included;
- read an Exam's text, or look at the original PDF when it has diagrams or formulas;
- search the Exams you've downloaded by keyword;
- compose a **Practice Exam** from them, citing the Exams each question is based on.

It covers every UPC School: 40,904 Exams across 3,459 Subjects, 303 Degree Plans and 22 Schools. The largest are Terrassa (ESEIAAT, 10,312 Exams), FIB (8,982), ETSEIB (7,500), FME (4,918), Vilanova (EPSEVG, 3,850), ETSETB (3,242), EPSEB (2,173), EEBE (1,109) and Manresa (1,026). An Exam can be tagged with several Schools.

Upgrading from the first, ETSEIB-only release? The first start after the update rebuilds the index for every School. That takes a few seconds, once, and keeps the Exams you've already downloaded. The same happens once after an update that reads titles differently (for example, "Recuperació" as a Resit).

> [!IMPORTANT]
> **Colzes is unofficial and is not affiliated with, endorsed by, or run by the Universitat Politècnica de Catalunya (UPC).** It is a student project. See [Privacy, data and licences](#privacy-data-and-licences).

## Requirements

- **Node.js 22.13 or newer** (`node --version`). Colzes uses Node's built-in SQLite.
- A **UPC account**, to read Exams. Almost every Exam (40,642 of 40,904) is restricted to the UPC community. Searching and listing work without one.
- **Google Chrome, Brave or Firefox**, for the `npx @m2gas/colzes login` window.

## Install

You don't need to install anything by hand. Your MCP client starts Colzes with `npx`, which downloads it on first use:

```sh
npx -y @m2gas/colzes
```

On its own, that command just waits for an MCP client on stdin and stdout, so you'll normally put it in your client's configuration (below) instead of running it. Run `npx @m2gas/colzes --version` to check the installed version.

On first start, Colzes loads the bundled Exam index (a few seconds), so it works right away with no long sync. On each later start, it fetches only the Exams added to UPCommons since then.

> [!TIP]
> If an MCP client times out on first start while `npx` downloads the package on a slow connection, install Colzes globally once (`npm install -g @m2gas/colzes`) and use `"command": "colzes"` (with no `args`) in your client config to avoid the download delay.

## Connect your agent

### Claude Code

```sh
claude mcp add colzes -- npx -y @m2gas/colzes
```

Add `--scope user` to have it in every project.

### Claude Desktop

Open *Settings → Developer → Edit Config* and add Colzes to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "colzes": {
      "command": "npx",
      "args": ["-y", "@m2gas/colzes"]
    }
  }
}
```

Restart Claude Desktop. If it can't find `npx` on Windows, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "@m2gas/colzes"]`.

### Cursor

Add the same block to `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

```json
{
  "mcpServers": {
    "colzes": {
      "command": "npx",
      "args": ["-y", "@m2gas/colzes"]
    }
  }
}
```

### Other MCP clients

Any client that can start a local stdio server works: the command is `npx`, and the arguments are `-y @m2gas/colzes`.

## Log in to UPCommons

To read restricted Exams, either let your agent call the `login` tool directly from chat, or sign in once from a terminal:

```sh
npx @m2gas/colzes login
```

A browser window opens at UPCommons. Sign in there with your usual UPC account, through UPC's own login page (`login.upc.edu`), including the two-factor step. When you're in, Colzes keeps only the **UPCommons session token**, closes the window and deletes that browser profile.

- **Colzes never sees, asks for or stores your password.** You type it into UPC's page, not into Colzes.
- The UPC single sign-on cookies aren't kept, so the stored token can't open your UPC email or intranet.
- The token lasts 30 minutes, and Colzes renews it automatically while the server is running. After a longer break, your agent can open the login window again or ask you to run `npx @m2gas/colzes login`.
- A server that is already running picks up a new login or logout without a restart.
- The window opens in **Google Chrome, Brave or Firefox**, whichever you have. If your default browser is one of them, Colzes uses it; otherwise it tries Chrome, then Brave, then Firefox (and Microsoft Edge or Chromium if you have neither). Snap and flatpak installs on Linux work too.
- It's a separate, empty browser profile, not your everyday one: you won't be signed in to anything there, and your own profile, cookies and open windows aren't touched. You can keep your browser open while you log in.
- To pick the browser yourself, set `COLZES_BROWSER` to `chrome`, `brave` or `firefox`, or to a browser's executable path (for example `COLZES_BROWSER=firefox npx @m2gas/colzes login`). A path to any other Chromium-based browser works too.

To end the session and delete the token from your computer:

```sh
npx @m2gas/colzes logout
```

You don't need to log in to search Subjects or list Exams. Only reading a restricted Exam needs a session. The few open-access Exams are always readable.

## Tools

These are the tools Colzes gives your agent. You don't call them yourself; just ask your agent in plain language ("find the last five years of Física I Finals").

| Tool | What it does |
| --- | --- |
| `prepare_practice_exam` | Fast one-call setup for Practice Exams: resolves the Subject (by name, shorthand like `F1`/`M2`/`PRO1`, or code), checks login, and reads & cleans the top Exams concurrently. |
| `find_subjects` | Finds Subjects by name (accents, case and "I" vs "1" don't matter, small typos are forgiven), shorthand/acronym or official code, best match first. Each result shows the Subject's Degree Plans, Schools, number of Exams and how it matched (`code`, `name`, `acronym`, `prefix`, `words`, `fragment` or `fuzzy`). You can filter by School or Degree Plan; without a filter, your [default](#your-default-school-and-degree-plan) applies. When nothing (or only a typo guess) matches in the index, it asks UPCommons and adds what it finds there (`live`); see below. |
| `list_degree_plans` | Lists the Degree Plans with their number of Exams, so the agent can match "GETI 2022" to the right one. Only your default School's, once you have one, unless the agent asks for others. |
| `list_exams` | Lists a Subject's Exams with year, kind, Partial number, language, whether solutions are included, access (open or restricted), whether it's downloaded, and a UPCommons link. You can filter by years, kind and language. |
| `search_exams` | Keyword search over Exam titles and the text of the Exams you've downloaded. The agent searches in Catalan, Spanish and English. |
| `get_exam` | Reads an Exam: downloads it the first time, then serves it from your computer. Returns the text and a link to the original PDF. |
| `sync_subject` | Downloads every Exam of one Subject, so you can search all of it offline. PDFs are fetched when you open them. |
| `save_practice_exam` | Lays out a Practice Exam your agent composed (Markdown or HTML) as an HTML page, saves it and opens it in your browser. It never overwrites a file. |
| `add_practice_exam_solutions` | Streams worked solutions live into an open Practice Exam page from this session (via its `exam_handle`) and atomically rewrites the saved HTML file so reloads and offline opens have them permanently. |
| `login` | Opens the same throwaway UPCommons browser login window directly from chat so you can authenticate without switching to a terminal. |
| `set_default` | Remembers, changes or clears your default School and Degree Plan. |
| `status` | Your default School and Degree Plan, whether you're logged in and until when, how fresh the index is, and how many Exams are indexed and downloaded. |

### Your default School and Degree Plan

Colzes remembers your School and Degree Plan, so your agent doesn't keep asking for them and "Física I" means yours.

**When it's set:** on first use, if your School and Degree Plan are clear from the Subject you choose or from what you say. Many Subjects belong to several degrees; in that case the agent asks you once. Searching alone never sets it.

- **To change or clear it**, tell your agent: "change my default to FIB, Grau en Enginyeria Informàtica (Pla 2010)", or "clear my default School and degree". Choosing a Subject from another School later doesn't change it. After you clear it, the agent doesn't ask again until you set a new one. Ask for Colzes' `status` to see it.
- **It never hides other Schools.** If nothing matches well in your degree, Colzes tries your default School first and then every School, saying so. An exact Subject code always works, and when other Subjects also match, the result says so. Name another School or degree ("Física I at FIB"), or ask for every School, and that wins for that search only.
- It's kept in your [data folder](#where-your-data-lives), shared by all your agents there, and survives updates and `npx @m2gas/colzes logout`. It's never sent to UPCommons. If an update's index no longer has one of the names, Colzes ignores that name and says so.

### Subjects missing from the index

The index ships with every UPC School's Exams and tops itself up automatically. When you ask for a Subject it doesn't have (for example, one published since the seed was built), `find_subjects` asks UPCommons directly, across every School:

- It only asks when the index has no match, or only typo guesses (`fuzzy`). A normal search never leaves your computer.
- It searches UPCommons' course field for your words, and adds only the Exams of Subjects whose name or code really matches your query, so a loose hit doesn't fill your index with unrelated Subjects. Those Subjects come back marked `match: "live"`.
- It adds metadata only (titles, years, Degree Plans, Schools), never downloads an Exam, and makes at most two requests through the same polite, throttled client, giving up after 15 seconds.
- What it adds stays in your index, so the next search for that Subject is local, and `list_exams`, `search_exams`, `get_exam` and `sync_subject` work with it straight away.
- The same query isn't sent to UPCommons again for 15 minutes (1 minute after a failure).
- If UPCommons can't be reached, you get the local results plus a `note` saying so, never an error.

Each Exam's kind (Final, Partial, Resit or Quiz) comes from its title, or from its downloaded text when the title doesn't say. See [How Exam kinds are classified](#how-exam-kinds-are-classified).

## How Exam kinds are classified

Knowing which Exams are Finals and which are Partials matters when your agent builds a Practice Exam "like a Final". UPCommons doesn't store the kind as data. It's only in the title, and many titles don't say it: 22,176 of the 40,904 Exams (**54.2%**; 76.9% of those tagged ETSEIB) have titles like "QUÍMICA II (2n quadrimestre)" or "FÍSICA (Examen 1r quadrim.)", which give only the term.

Colzes classifies each Exam in three steps:

1. **The title.** When the seed is built, the title is parsed for explicit words: "Examen final", "Parcial 2", "3r Parcial", "Reavaluació", "Recuperació", "Control", "Quiz", "solucions". This gives 18,728 Exams a kind: 9,957 Partials, 7,367 Finals, 934 Quizzes and 470 Resits. A standalone "Examen de recuperació" (or "examen final de recuperació") is a Resit. A "recuperació" of a Partial or Control ("Recuperació 1r parcial", "Recuperació control") is that Partial or Quiz, because it covers that material. A "recuperació" of anything else ("tema 4", "laboratori", "Part 1", "Recuperación 2") stays `unknown`. "RECUPERACIÓ DE LA INFORMACIÓ" is a Subject, not a retake.
2. **The downloaded text.** When an Exam is downloaded (by `get_exam` or `sync_subject`) and its title names no kind, Colzes reads the header of its text with the same rules. The header is the first few lines, up to the first problem. Many Exams open with a line like "FÍSICA 1, 16 de gener de 2025 … EXAMEN FINAL". The title always wins when it names a kind. Exams you downloaded before this feature are classified once when the server starts, from the text already on your computer, with no requests to UPCommons.
3. **Your agent's judgement.** Whatever is still `unknown` is left to the agent, which can read the title, the date and the Exam itself. `list_exams` always reports `kind_counts`, so a "Final" filter never silently hides the unknowns.

Every Exam says where its kind came from in `kind_source`: `title`, `text` or `none`. So `unknown` now means "not downloaded yet, and the title doesn't say", or "downloaded, and the header doesn't say either". Downloading a Subject with `sync_subject` is the way to classify more of it.

The text step is deliberately conservative, because a wrong kind is worse than `unknown`:

- It reads only the header. The body of an Exam is full of kind words that mean something else: "temperatura final", "volum de control", "derivades parcials".
- It ignores the Subject's own name, so "Examen de Control Digital" is not a Quiz.
- It counts only explicit markers: "Examen final", "Examen parcial", "Reavaluació", "2n Control", "Parcial 1", "Midterm exam". A bare "Final" or "Control" doesn't count.
- A header that names two kinds ("1r Parcial i 2n Control") stays `unknown`. The one exception is "examen final de reavaluació", which is a Resit, as in titles.
- A header line with "Recuperació" is read whole, with the title rules: "Examen de recuperació del 2n parcial" is Partial 2. A "recuperació" of something that isn't a kind ("Recuperació de laboratori") makes the whole header `unknown`.

**It's deterministic, and there's no AI on the server.** Classification is a few pure rules in [`src/seed/title-parser.ts`](src/seed/title-parser.ts). The same text always gives the same kind, it runs offline in microseconds, and it needs no API key. Judging the cases the rules can't settle is left to your agent, which is already a language model. This is the same split as for Practice Exams ([ADR 0002](docs/adr/0002-agent-composes-practice-exams.md)): the server finds and serves, and the agent thinks.

### What we measured

| | Exams | Unknown kind |
| --- | --- | --- |
| Title only (the seed, every School) | 40,904 | 22,176 (54.2%) |
| Title only, Exams tagged ETSEIB | 7,500 | 5,769 (76.9%) |
| CONTROL DE PROCESSOS (240EI011), title only → after download | 57 | 33 (57.9%) → 11 (19.3%) |
| TERMOTÈCNIA (240171), title only → after download | 45 | 33 (73.3%) → 14 (31.1%) |
| Both Subjects, title only → after download | 102 | 66 (64.7%) → 25 (24.5%) |

Measured for the text step, without logging in:

- **Real headers:** all 4 open-access ETSEIB Exams, downloaded through Colzes' normal throttled client. All 4 already have a kind from their title, so they can't show any gain. They do show how real headers read. 2 agree with the title ("EXAMEN FINAL", and "Midterm exam" for a Partial). 1 says nothing ("EXAMEN DE LABORATORI"). 1 contradicts its title: the header says "REAVALUACIÓ 1a PART" under a title that says "Examen final", and the title wins.
- **Synthetic headers from every real title** (ticket 12, on the ETSEIB-only seed): each of the 7,698 seed titles was put into a header laid out like those 4 real ones, followed by a problem full of misleading words ("velocitat final", "volum de control", "pressions parcials", "com a l'examen final"). For the 1,920 titles that name a kind, the header step finds the same kind and number in 1,908 (99.4%). The other 12 stay `unknown` on purpose: two kinds in one title ("Examen parcial_Quiz"), a bare "Control", "recuperació parcial", "3 Control", and the typo "Exame Final". None got a different kind. For the 5,778 titles with no kind, **0** were given one, so the problem text never leaked in.

**Measured on real restricted Exams (2026-11-28).** The maintainer logged in, ran `sync_subject` on two Subjects (102 Exams, all downloaded, none failed), then ran `colzes kind-report`. Only counts were read: no Exam text left the machine.

- **Titles with no kind: 41 of 66 classified from the text (62.1%):** 22 Finals, 15 Partials and 4 Resits. The other 25 stay `unknown`. We haven't looked into why each one does. These 41 kinds haven't been checked by hand against their headers.
- **Titles that do name a kind** (an indirect check): for 36 Exams, 31 headers agree with the title, 4 say nothing, and 1 disagrees. When they disagree the title wins, but nobody has checked which of the two was right. This is a small sample from two Subjects, and it compares headers with titles, so it doesn't measure the accuracy of the 41 above.
- **All of ETSEIB after downloading only these two Subjects:** `unknown` goes from 5,778 to 5,737. Every Subject that students sync gets classified the same way, offline, with no LLM.

How many of the 22,176 unknowns this fixes depends on each Subject's headers. An Exam whose PDF has no extractable text (for example a scan) stays `unknown` unless its title names a kind. To measure another Subject, see [Measuring kind classification](#measuring-kind-classification-maintainers).

## The Practice Exam prompt

Colzes also offers a **Practice Exam** prompt (`practice_exam`). In clients that show MCP prompts (often as a `/` command), pick it and fill in:

- **subject** (required): name, acronym or code;
- **topics**: what to focus on. The default is the whole Subject, weighted like its Exams;
- **length**: for example "3 problems" or "like a Final". The default is a typical Final;
- **count**: how many Practice Exams, 1 to 5. The default is 1. With more, each is its own numbered file (`practice-exam-<code>-<date>.html`, `-2`, `-3`, …), no question repeats across them, and their difficulty stays comparable;
- **solutions**: `on-demand` (default), `yes` (inline), or `no`. By default, your Practice Exam opens in the browser immediately so you can start working right away while your agent streams worked solutions live into each question's collapsed **Solution** panel (and saves them into the HTML file on disk so reloads and offline opens have them permanently);
- **format**: the file you get. The default is `html`: one page that Colzes saves and opens in your browser, with formulas typeset (KaTeX, so it needs an internet connection), one question at a time, a timer, light or dark (it follows your system until you use the light/dark button), solutions folded away until you open them, and a print layout for Print → Save as PDF (all the questions, then the solutions). `pdf` asks your agent to typeset it with LaTeX, if a TeX engine such as `tectonic` is installed, and falls back to HTML if not. `markdown` gives a `.md` file.

The prompt guides your agent through preparing the Subject's Exams (`prepare_practice_exam`), composing the Practice Exam (`save_practice_exam`), and streaming worked solutions (`add_practice_exam_solutions`). Each question cites the Exams it was based on (title, year and UPCommons link). Your agent writes the Practice Exam itself: Colzes needs no AI API key, only lays out what the agent wrote, and never generates or grades anything. The file goes in `~/Colzes` by default (or a folder you ask for). Set `COLZES_NO_OPEN=1` to save without opening.

## Privacy, data and licences

- **Unofficial.** Colzes is a student project, not affiliated with UPC. UPCommons is UPC's repository; Colzes only uses its public API and, after you log in, the access your own account already has in a browser.
- **No passwords.** Colzes never handles your UPC password. It stores only a 30-minute UPCommons session token, in a file only your user can read, and `npx @m2gas/colzes logout` deletes it.
- **Restricted Exams stay on your computer.** Exams are downloaded with your own session and cached only in your local data folder. Colzes has no remote server of its own and sends Exams nowhere. Your agent sees an Exam only when it reads it.
- **Local-only live solutions bridge.** While worked solutions are being streamed into an open Practice Exam HTML page, Colzes binds an ephemeral HTTP/SSE listener on `127.0.0.1` only, authenticated with a random per-exam token and accepting `file://` pages only (`Origin: null`). Once all solutions arrive, the rewritten HTML file on disk is completely self-contained with no loopback URL or `connect-src`.
- **Exam PDFs are not ours to share.** Exams in UPCommons remain **all rights reserved** ("Tots els drets reservats") by their authors and UPC. Use them for your own study, and don't redistribute them.
- **Metadata is CC0.** The Exam metadata shipped with Colzes (titles, Subjects, Degree Plans, dates) comes from UPCommons' public API, where it is published under CC0.
- **Colzes' code is MIT-licensed** ([LICENSE](LICENSE)). The MIT licence covers the code only, not the Exams.
- **Polite to UPCommons.** Colzes sends requests through a throttled client with a descriptive user-agent.

### Where your data lives

Your index, downloaded Exams, default School and Degree Plan, and session token live in one folder:

| OS | Folder |
| --- | --- |
| Linux | `$XDG_DATA_HOME/colzes`, or `~/.local/share/colzes` |
| macOS | `~/Library/Application Support/colzes` |
| Windows | `%LOCALAPPDATA%\colzes` |

Set `COLZES_DATA_DIR` to use another folder. Deleting the folder removes everything Colzes stored. The index comes back from the bundled metadata on the next start.

## Development

To try every feature by hand, step by step, follow the [user manual](docs/USER-MANUAL.md).

```sh
git clone https://github.com/m2gas/colzes-upc.git
cd colzes-upc
npm install        # also builds dist/
npm test           # vitest, against a stub of UPCommons; never touches the real site
npm run typecheck
```

Before working on the code, read `CLAUDE.md`, `GLOSSARY.md`, `docs/adr/` and `docs/decision-log.md`.

To point an MCP client at your checkout, use `node /path/to/colzes-upc/dist/cli.js` as the command.

### Rebuilding the metadata seed (maintainers)

`seed/seed.sql` is the Exam metadata shipped with the package. It's a plain SQL text file, so changes show up in git diffs. To rebuild it from UPCommons' public API for the Schools in `config/scope.json`:

```sh
npm run build-seed
```

This takes about 30 minutes for every School (410 pages of 100 Exams, oldest upload first, throttled to one request at a time). It downloads metadata only, never PDFs. `config/scope.json` names UPCommons' Exàmens community itself, so a new School's Exams are included on the next rebuild with no config change. The rows are grouped into multi-row `INSERT`s, one row per line, so a rebuild's diff still shows each Exam that changed. If a release's seed covers different scopes from a student's index, the first start rebuilds the index from it and keeps their downloaded Exams.

After changing the title rules in `src/seed/title-parser.ts`, bump `TITLE_PARSER_VERSION` and recompute the kinds in the shipped seed from the titles already in it, offline:

```sh
node dist/cli.js reparse-seed            # rewrites seed/seed.sql; --seed and --out pick other files
```

It makes no requests and changes only the parsed columns (kind, number, solutions) and the seed's `-- title-parser:` line. A student's index loaded from a seed with another `-- title-parser:` version is rebuilt from the new seed once, on the next start, keeping their downloaded Exams and the kinds read from them. (Bump `HEADER_PARSER_VERSION` too when header rules change: cached texts are then re-read offline.)

### Measuring kind classification (maintainers)

To see how well kinds are read from real Exams' text, use your own account. Log in, ask your agent to download a big Subject whose titles mostly name no kind, then run the offline report:

```sh
npx @m2gas/colzes login
# In your agent: "sync_subject 240EI011" (CONTROL DE PROCESSOS: 57 Exams, 33 without a kind in the title)
#            or "sync_subject 240171"   (TERMOTÈCNIA: 45 Exams, 33 without)
npx @m2gas/colzes kind-report            # add --headers to see each header as Colzes read it
```

`kind-report` reads only your local data folder and makes no requests. It prints how many downloaded Exams with no kind in their title were classified from their text, per kind, and how many are still unknown. For Exams whose title does name a kind, it prints how often the text agrees. `--headers` lets you check each classification by hand. `--json` gives the same numbers as JSON. The headers it prints come from restricted Exams, so don't paste them anywhere public. Share only the counts.
