# Colzes user manual: try every feature

A hands-on walk through every feature of Colzes, as a student would use it. Follow it top to bottom, tick each box, and paste the [Report back](#report-back) block to the agent at the end.

It is written for the maintainer's machine: Linux, Brave and Firefox (no Chrome), Node ≥ 22.13, a checkout of this repo, a past `colzes login`, and a real data dir at `~/.local/share/colzes` holding 102 downloaded Exams of CONTROL DE PROCESSOS (240EI011) and TERMOTÈCNIA (240171).

Terms follow [`GLOSSARY.md`](../GLOSSARY.md): **Exam** (a real past exam paper in UPCommons), **Practice Exam** (what your agent composes), **Final**, **Partial**, **Resit**, **Quiz**, **Subject**, **Degree Plan**, **School**.

Updated for **`0.1.0`** (12 tools — adding `prepare_practice_exam`, `add_practice_exam_solutions`, and `login` — plus the `practice_exam` prompt). Every command, tool name, argument and message below was checked against the source (`src/main.ts`, `src/tools/`, `src/prompts/`, `src/session/`, `src/exams/`). The expected values come from the real seed of every UPC School (`seed/seed.sql`: 40,904 Exams, 3,459 Subjects, 303 Degree Plans, 22 Schools). Numbers can move by a few if UPCommons published new Exams since 2026-11-27. That's the top-up working, not a failure.

**Contents**

1. [Setup](#1-setup)
2. [Features](#2-features), F1 to F20
3. [Troubleshooting](#3-troubleshooting)
4. [Report back](#report-back)
5. [Known issues found while writing](#known-issues-found-while-writing)

---

## 1. Setup

### 1.1 Build the checkout

```sh
cd /path/to/colzes-upc          # your checkout
node --version                       # v22.13 or newer
npm ci && npm run build
ls dist/cli.js                       # exists
node dist/cli.js help                # prints the Usage text (commands and environment variables)
export COLZES_REPO="$PWD"
```

- [ ] Build passes and `node dist/cli.js help` prints the usage.

### 1.2 Use a throwaway data dir

Your real data dir holds 102 downloaded Exams and your session. To see what a new student sees, run the manual against a **new folder that doesn't exist yet**. Don't use `mktemp -d`: it creates the folder with mode 0700, which would hide whether Colzes creates it 0700 itself (see F18).

```sh
export COLZES_DATA_DIR="$HOME/colzes-try"
test ! -e "$COLZES_DATA_DIR" && echo "fresh"     # must print "fresh"
export COLZES_LOG="$HOME/colzes-try-log.txt"     # outputs to scan for tokens at the end (F18)
: > "$COLZES_LOG"
```

Every terminal command in this manual (`node dist/cli.js login`, `logout`, `kind-report`) reads `COLZES_DATA_DIR` from your shell. Your MCP clients get it from their own config (1.4 and 1.5). Your session lives in the data dir, so you'll log in again for the throwaway one (F8). The real one isn't touched.

### 1.3 A terminal helper for tool calls

Some steps call a tool straight from the terminal, through the MCP Inspector's CLI mode. Each call starts a fresh Colzes server, makes one request, and stops it.

```sh
cz() {
  npx -y @modelcontextprotocol/inspector --cli \
    -e COLZES_DATA_DIR="$COLZES_DATA_DIR" \
    -e COLZES_UPCOMMONS_URL="${COLZES_UPCOMMONS_URL:-https://upcommons.upc.edu/server/api}" \
    node "$COLZES_REPO/dist/cli.js" "$@" 2>/dev/null | tee -a "$COLZES_LOG"
}
cz --method tools/list | grep '"name"'      # 12 tools
```

Two traps, both found while writing this manual (see [Known issues](#known-issues-found-while-writing)):

- **The Inspector does not pass your shell's environment to the server.** An exported `COLZES_DATA_DIR` is ignored, and the server silently uses your real `~/.local/share/colzes`. Always pass it with `-e`, as `cz` does.
- **`--tool-arg key=value` parses the value as JSON**, so `subject_code=240171` arrives as a number and fails with `Input validation error: … expected string, received number`. Quote string values as JSON: `--tool-arg 'subject_code="240171"'`. Numbers (`year_from=2020`) stay unquoted.

On Node 22.22 the Inspector (tested with 2.17.0) prints an `EBADENGINE` warning. It still works.

### 1.4 Register the server in Claude Code

```sh
claude mcp add colzes-dev -e COLZES_DATA_DIR="$COLZES_DATA_DIR" -- node "$COLZES_REPO/dist/cli.js"
claude mcp list                    # colzes-dev: node …/dist/cli.js - ✓ Connected
```

Add `-s user` to have it in every project. Start a new `claude` session after any change: the server starts with the session. In the session, `/mcp` shows `colzes-dev` with its 12 tools and the `practice_exam` prompt. Tools show up to the agent as `mcp__colzes-dev__<tool>`.

If you already have a `colzes` server registered (for example the `npx -y @m2gas/colzes` one from the README), remove it or disable it while testing, so the agent doesn't mix them up.

### 1.5 Register the server in Claude Desktop

Open *Settings → Developer → Edit Config* (on Linux the file is usually `~/.config/Claude/claude_desktop_config.json`) and add:

```json
{
  "mcpServers": {
    "colzes-dev": {
      "command": "node",
      "args": ["/path/to/colzes-upc/dist/cli.js"],
      "env": { "COLZES_DATA_DIR": "/home/<you>/colzes-try" }
    }
  }
}
```

Use absolute paths: Desktop doesn't expand `~` or `$HOME`. If `node` on Desktop's PATH is older than 22.13 (for example with nvm), put the full path from `which node` in `"command"`. Quit and restart Claude Desktop. Colzes then appears in the tools/connectors menu.

If you use both clients, point them at the **same** `COLZES_DATA_DIR`. They then share one index, one cache and one session.

### 1.6 Going back to the real data dir

When you're done:

```sh
unset COLZES_DATA_DIR COLZES_UPCOMMONS_URL
claude mcp remove colzes-dev
claude mcp add colzes-dev -- node "$COLZES_REPO/dist/cli.js"     # no -e: uses ~/.local/share/colzes
```

In Claude Desktop, delete the `"env"` entry (or the whole `colzes-dev` block) and restart. To remove the throwaway data, run `node dist/cli.js logout` with `COLZES_DATA_DIR="$HOME/colzes-try"` first, then `rm -rf "$HOME/colzes-try" "$COLZES_LOG"`.

- [ ] Claude Code: `colzes-dev` connected, 12 tools and 1 prompt in `/mcp`.
- [ ] Claude Desktop: `colzes-dev` listed with its tools (skip if you don't use Desktop).

---

## 2. Features

Each feature says what it's for, what to do, and what you should see. "Ask the agent" means typing the sentence to Claude Code or Claude Desktop. The tool call it should trigger is shown underneath. If the agent picks a different but reasonable call, that's fine: note it.

### F1. First start and seed load

**For:** Colzes works the moment it's installed, with no long sync. On the first start it loads the Exam metadata shipped in `seed/seed.sql` into a local SQLite store.

**Steps:**

1. `test ! -e "$COLZES_DATA_DIR" && echo fresh` should still print `fresh`. If it doesn't, F1 already happened (for example in 1.4). Then `rm -rf "$COLZES_DATA_DIR"` and restart the client.
2. Start a new Claude Code session (or run `cz --method tools/call --tool-name status`).
3. `ls -la "$COLZES_DATA_DIR"`

**Expected:**

- The first start takes about 3 seconds, most of it loading the index of every School. Later starts take under a second.
- The data dir has `colzes.sqlite` (about 66 MB), plus `colzes.sqlite-wal` and `-shm`, and an empty `pdfs/`.
- The server logs `[colzes] First start: loading the Exam index from /path/to/colzes-upc/seed/seed.sql (a few seconds)…`, then `[colzes] Loaded seed /path/to/colzes-upc/seed/seed.sql into /home/<you>/colzes-try` to stderr. You see it in the `cz` output if you drop the `2>/dev/null`, or in Claude Code's MCP logs (`claude --debug`).
- `status` reports `index.exams_indexed: 40904`, `exams_cached: 0`, and `seed_loaded_at` set to now.

- [ ] F1 passes.

### F2. The background top-up

**For:** Exams published after the seed was built show up without a new release. On every start, Colzes asks UPCommons' public API for Exams added after its newest one (by `dc.date.accessioned`), in the background, without delaying the MCP handshake.

**Steps:** In a running Claude Code session, ask the agent:

> Check Colzes' status.

→ `status` with no arguments. Wait 15 seconds and ask again.

**Expected:** `index.top_up`:

- Right after start: `state: "running"`, `finished_at: null`, `exams_added: null`.
- A few seconds later: `state: "succeeded"`, `exams_added: 0` (or a small number if UPCommons published Exams after 2026-11-27 12:57:30Z, the seed's newest), `message: null`, and `index.last_sync_at` equal to `top_up.finished_at`. If Exams were added, `exams_indexed` grows by `exams_added` and `newest_exam_added_at` moves.
- The server logs `[colzes] Top-up succeeded` (or `Top-up succeeded: N new Exams`).

`cz` can't show the finished state: each `cz` call stops the server straight away, so it always sees `running`. Use the agent.

- [ ] F2 passes.

### F3. `status` (`index`, `session` and `default`)

**For:** the agent can tell how fresh the index is, how much is downloaded, and whether you're logged in, before relying on recent Exams or reading restricted ones.

**Steps:** `cz --method tools/call --tool-name status`, or ask the agent "Am I logged in to UPCommons in Colzes?"

**Expected** (before F8's login, on the throwaway dir):

```json
{
  "index": {
    "exams_indexed": 40904,
    "exams_cached": 0,
    "newest_exam_added_at": "2026-11-27T12:57:30Z",
    "seed_loaded_at": "<when F1 ran>",
    "last_sync_at": "<after F2: when the top-up finished>",
    "top_up": { "state": "…", "started_at": "…", "finished_at": "…", "exams_added": 0, "message": null }
  },
  "session": {
    "logged_in": false,
    "expires_at": null,
    "message": "Not logged in to UPCommons. Ask the student to run `colzes login` in a terminal, then try again."
  },
  "default": { "state": "unset", "school": null, "degree_plan": null, "message": "No default School and Degree Plan in use yet. …" }
}
```

After F8, `session` is `{ "logged_in": true, "expires_at": "<about 30 minutes after the login>", "message": null }`. The token itself never appears.

- [ ] F3 passes (session part checked again in F8, F13 and F14).

### F4. `find_subjects`

**For:** you find your Subject the way you'd name it: official code, part of the name with or without accents, Roman or Arabic numerals, an acronym, or with a typo. School and Degree Plan filters narrow it down. Each result has `code`, `name`, `degree_plans`, `schools`, `exam_count` and `match`, which says how sure the match is, best first: `code`, `name`, `acronym`, `prefix`, `words`, `fragment`, `fuzzy`. Results come in that order, then by how much of the name the query covers, then by Exam count. Typo-tolerant (`fuzzy`) matches appear only when the other kinds found fewer than 5 Subjects, and at most 10 of them. When the index has no match, or only `fuzzy` ones, Colzes asks UPCommons for the query across every School (ticket 14): Subjects it finds there whose name or code matches are added to the index and come back as `match: "live"`, with a `note`. Expected values for the live rows were measured against real UPCommons on 2026-11-28.

**These rows are measured without a default School and Degree Plan (F19).** If the agent has already stored one, first tell it "clear my Colzes default". While none was ever stored, each result also has a `default` whose note tells the agent about `set_default`.

Ask the agent each of these, or run the `cz` line:

| Ask the agent | Tool call | Expected |
| --- | --- | --- |
| "Find Subject 240EI011 in Colzes." | `find_subjects { query: "240EI011" }` | One result: `CONTROL DE PROCESSOS`, `match: "code"`, `exam_count: 57`, Degree Plans `MÀSTER UNIVERSITARI EN ENGINYERIA DE L'ENERGIA (Pla 2022)` and `MÀSTER UNIVERSITARI EN ENGINYERIA INDUSTRIAL (Pla 2014)`, School `Escola Tècnica Superior d'Enginyeria Industrial de Barcelona`. |
| "Find termotecnia." (no accent) | `find_subjects { query: "termotecnia" }` | 6 results. First three separate `TERMOTÈCNIA`, all `match: "name"`: `240171` (45 Exams; GETI Pla 2010 and 2022 plus Automoció Pla 2017; Schools ETSEIB and Manresa), `240782` (2 Exams, GRAU EN TECNOLOGIES INDUSTRIALS I ANÀLISI ECONÒMICA) and `25020` (2 Exams, Terrassa and EEBE). Same name, different codes: never merged. Then two `TERMOTÈCNIA I MECÀNICA DE FLUIDS` (`prefix`, Nàutica) and `280640 TERMODINÀMICA APLICADA I TERMOTÈCNIA` (`words`). |
| "Find fisica i." | `find_subjects { query: "fisica i" }` | 32 results. First 18 `FÍSICA I` (one is spelled `FÍSICA 1`), `match: "name"`, by Exam count: `340023` 81 (Vilanova), `21763` 47, `3200031` 45, … `240016` 25 … `240714` 1. Then `FÍSICA I (H)` (`prefix`), `FÍSICA APLICADA I` and `FONAMENTS DE FÍSICA I (…)` (`words`), and last `BIOFÍSICA I`, `230488 ASTROFÍSICA I COSMOLOGIA` (`fragment`, "astro**física i** cosmologia"). No plain `FÍSICA II`: a numeral matches only the same numeral. Accents ignored. |
| "Find física 1." | `find_subjects { query: "física 1" }` | The same 18 `FÍSICA I` / `FÍSICA 1` first, `match: "name"`: Roman and Arabic numerals are equal. |
| "Find fisca." (typo) | `find_subjects { query: "fisca" }` | 5 results, all `match: "words"`: five `GESTIÓ FISCAL, MERCANTIL, COMUNITÀRIA I FINANCERA` (Terrassa, 1993 plans), because "fisca" starts "FISCAL". **No FÍSICA**: with 5 strict matches the fuzzy tier doesn't run. See known issue 9. On the ETSEIB-only seed this gave 10 `fuzzy` FÍSICA results. |
| "Find electrotecnica." (typo for ELECTROTÈCNIA) | `find_subjects { query: "electrotecnica" }` | 10 results (the cap), all `match: "fuzzy"`, all named `ELECTROTÈCNIA`, by Exam count: `240053` 45, `23702` 20, `23763` 19, then `17378`, `240761`, `25019` (7 each), `17354`, `340121`, `14578`, `29542`. No `ELECTRÒNICA`. |
| "Find the Subject CP." (acronym) | `find_subjects { query: "CP" }` | 8 results, all `match: "acronym"`. First `240EI011 CONTROL DE PROCESSOS` (57) and `240EQ013 CONTROL DE PROCESSOS` (7), then other Schools' CP Subjects such as `26251 CÀLCUL DE PROBABILITATS` and `320030 COMPLEMENTS DE PROGRAMACIÓ`, plus `POL322 CALORIMETRIA DE POLÍMERS`. Within the tier, a name the query covers more of comes first, then more Exams. "de" is skipped when building the acronym. |
| "Find física i in GETI at ETSEIB." | `find_subjects { query: "fisica i", school: "ETSEIB", degree_plan: "GETI" }` | 2 results: `240016 FÍSICA I` (`name`), then `230488 ASTROFÍSICA I COSMOLOGIA` (`fragment`). The Enginyeria Química `FÍSICA I` (21763) and 240714 are gone. "GETI" matches GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS by acronym. Each result still lists all its Degree Plans. |
| "Find control de processos in a Pla 2022 Degree Plan." | `find_subjects { query: "control de processos", degree_plan: "Pla 2022" }` | Only `240EI011` (240EQ013's only plan is Pla 2012). |
| "Find zzzz." | `find_subjects { query: "zzzz" }` | `"subjects": []`, not an error, and a `note` saying Colzes also asked UPCommons and it has no other Subject matching. Asking again within 15 minutes gives `[]` with no note (no new request). |
| "Find Programació 1." (not an ETSEIB Subject) | `find_subjects { query: "Programació 1" }` | After a few seconds, 3 results, all `match: "live"`: `340371 PROGRAMACIÓ I` (32 Exams, EPSEVG), `28002 PROGRAMACIÓ I` (20, FIB), then `270204 ALGORÍSMIA I PROGRAMACIÓ 1` (60, FIB). `note`: "…asked UPCommons and added 3 Subject(s) marked "live"…". No `PROGRAMACIÓ I ESTRUCTURES DE DADES`: UPCommons returns it, but its "I" is "and", so it doesn't match. |
| "Find programacio 1." (again, right after) | `find_subjects { query: "programacio 1" }` | At once, the same 3 Subjects from the index: `name`, `name`, `words`. No `note`. Then "List the Exams of 270204." lists 60 Exams. |
| "Find física." | `find_subjects { query: "física" }` | Local results only (strong matches), no `note`: UPCommons isn't asked. |

Terminal form: `cz --method tools/call --tool-name find_subjects --tool-arg 'query="240EI011"'` (the quotes matter, see 1.3). Filters: add `--tool-arg 'school="ETSEIB"' --tool-arg 'degree_plan="GETI"'`.

- [ ] F4 passes: code, exact name first, numerals, accents ignored, typos (`fuzzy`), acronym, school and degree_plan filters, no match, live lookup (`live`, then local on the second ask).

### F5. `list_degree_plans`

**For:** the agent maps "I'm in GETI 2022" to the exact Degree Plan name, to pass as `degree_plan` to `find_subjects`.

| Ask the agent | Tool call | Expected |
| --- | --- | --- |
| "Which Degree Plans does Colzes have?" | `list_degree_plans {}` | 303 Degree Plans sorted by name, each with `exam_count`, from `ARQUITECTURA (Pla 1993)` (1) to … The biggest: `GRAU EN ENGINYERIA INFORMÀTICA (Pla 2010)` (5,405), `GRAU EN ENGINYERIA MECÀNICA (Pla 2009)` (3,196). |
| "Which Degree Plans have ETSEIB Exams?" | `list_degree_plans { school: "ETSEIB" }` | 77 Degree Plans, e.g. `ENGINYERIA INDUSTRIAL (Pla 1994)` 2,912, `GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)` 658. Counts include only Exams also tagged ETSEIB. |
| "Which Degree Plans have Exams from the Manresa school?" | `list_degree_plans { school: "Manresa" }` | 33 Degree Plans, e.g. `GRAU EN ENGINYERIA D'AUTOMOCIÓ (Pla 2017)` 328, `GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)` 134. |
| "I'm in GETI 2022. What's the exact name of my Degree Plan?" | `list_degree_plans`, then the agent picks | `GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)`. |

- [ ] F5 passes.

### F6. `list_exams`

**For:** a Subject's Exams, newest first, with filters for year range, kind and language. Each Exam has `id`, `title` (verbatim), `year`, `kind`, `sequence`, `includes_solutions`, `languages`, `access`, `url`, `cached` and `kind_source`. `kind_counts` counts Exams per kind under every filter **except** kind, so a kind filter never hides how many are still `unknown`.

| Ask the agent | Tool call | Expected |
| --- | --- | --- |
| "List the Exams of 240EI011." | `list_exams { subject_code: "240EI011" }` | 57 Exams, 2014 to 2026, all `restricted`, 55 `cat` and 2 `spa`, all `cached: false`. `kind_counts`: final 10, partial 10, resit 4, quiz 0, **unknown 33**. `kind_source`: 24 `title`, 33 `none`. First: `CONTROL DE PROCESSOS ( Examen final 1r quadrimestre)`, 2026, `final`. |
| "TERMOTÈCNIA Exams from 2020 to 2024." | `list_exams { subject_code: "240171", year_from: 2020, year_to: 2024 }` | 24 Exams, years 2020 to 2024 only. `kind_counts`: final 4, partial 4, resit 2, unknown 14. |
| "Only the Finals of 240171." | `list_exams { subject_code: "240171", kind: "final" }` | 5 Exams, all `kind: "final"`, `kind_source: "title"`. `kind_counts` is still the whole Subject's: final 5, partial 4, resit 3, quiz 0, unknown 33. That's the warning in action: 33 Exams might be Finals too. |
| "240171 Exams in Spanish." | `list_exams { subject_code: "240171", language: "spa" }` | 21 Exams, all `languages: ["spa"]`. `language: "castellà"`, `"es"` or `"spanish"` give the same result (aliases). |
| "List the Exams of 999999." | `list_exams { subject_code: "999999" }` | Error: `No Subject with code "999999". Use find_subjects to look up its code.` |

Optional, after F11 or on the **real** data dir (see 1.6): `list_exams 240EI011` shows all 57 `cached: true` and `kind_counts.unknown: 11` instead of 33. Some former `unknown` Exams now say `kind_source: "text"`. For 240171, unknown goes from 33 to 14. These are the numbers in the README.

Terminal form: `cz --method tools/call --tool-name list_exams --tool-arg 'subject_code="240171"' --tool-arg year_from=2020 --tool-arg year_to=2024`.

- [ ] F6 passes: year range, kind, language, `kind_counts`, `kind_source`, `cached`.

### F7. `get_exam` without a session

**For:** reading an Exam's text. Open-access Exams never need a login. Restricted ones (40,642 of the 40,904) need your UPCommons session, and without one you get a clear message telling you to log in.

Make sure you're **not** logged in on the throwaway dir: `status` says `logged_in: false`.

**7a. Open access, no login.** 262 Exams are open access across UPC. At ETSEIB there are 4: 3 FÍSICA I (240016) and 1 ELECTROTÈCNIA (240761). Ask the agent:

> Read the Colzes Exam 8998dcf7-4bbb-4ef7-8545-002647f931ed.

→ `get_exam { exam_id: "8998dcf7-4bbb-4ef7-8545-002647f931ed" }`

Expected: `title: "FÍSICA I (Examen final, 1r quadrimestre)"`, `upcommons_link: "https://hdl.handle.net/2117/425510"`, a non-empty `text`, `text_source` either `upcommons` or `extracted`, `kind: "final"`, `kind_source: "title"`, `pdf_resource_uri: "colzes://exams/8998dcf7-4bbb-4ef7-8545-002647f931ed/pdf"`, and `pdf_size_bytes` > 0. The result also carries a `resource_link` to the PDF. Afterwards, `status` shows `exams_cached: 1` and `ls "$COLZES_DATA_DIR/pdfs"` shows `8998dcf7-….pdf`.

**7b. Restricted, no login.** Ask:

> Read the Colzes Exam 7dcff540-4331-481e-9ceb-a7029c809b33.

→ `get_exam { exam_id: "7dcff540-4331-481e-9ceb-a7029c809b33" }` (TERMOTÈCNIA, Final 2026)

Expected: an error result, and the agent tells you to run `colzes login`:

> Exam "TERMOTÈCNIA ( Examen final 1r quadrimestre)" is restricted to the UPC community and needs the student's UPCommons session. Not logged in to UPCommons. Ask the student to run \`colzes login\` in a terminal, then try again. Searching, listing and open-access Exams work without a session. See https://hdl.handle.net/2117/463523

If you get `Could not download Exam "…" from UPCommons: UPCommons answered <status> …` instead, UPCommons refused the anonymous read with a code other than 401/403. Report the status.

**7c. Unknown id.** `get_exam { exam_id: "nope" }` gives `No Exam with id "nope" in the index. Get Exam ids from list_exams or search_exams.`

- [ ] F7 passes: open access read with no login, restricted read gives the login message, unknown id gives a clear error.

### F8. `colzes login` (CLI)

**For:** reading restricted Exams as yourself. A browser window opens at UPCommons. You sign in through UPC's own page (`login.upc.edu`, with two-factor), and Colzes keeps only the 30-minute UPCommons session token. Colzes never sees your password (ADR 0001). Students can also trigger this browser login directly from chat through the MCP `login` tool (see [F20](#f20-the-login-mcp-tool)); F8 exercises the terminal command (`npx @m2gas/colzes login`, or `node dist/cli.js login` in a checkout) and browser options.

**Browser detection.** With no `COLZES_BROWSER`, Colzes uses your default browser if it's Chrome, Brave or Firefox, else tries Chrome → Brave → Firefox → Edge → Chromium. Your default is Brave, so a plain `node dist/cli.js login` opens Brave.

**Steps.** Run each once, with a `logout` in between (`node dist/cli.js logout`, see F14). Keep your everyday Brave/Firefox open: Colzes runs a separate instance.

```sh
ls -d /tmp/colzes-login-* ~/snap/*/common/colzes-login-* 2>/dev/null     # note what's there (probably nothing)

node dist/cli.js login 2>&1 | tee -a "$COLZES_LOG"                        # default: Brave
COLZES_BROWSER=firefox node dist/cli.js login 2>&1 | tee -a "$COLZES_LOG"  # by name
COLZES_BROWSER=/usr/bin/brave-browser node dist/cli.js login 2>&1 | tee -a "$COLZES_LOG"  # by path (optional)
```

Expected terminal output (Brave):

```
[colzes] Opening a browser window at https://upcommons.upc.edu/login. Sign in there with your UPC account (including the two-factor step); Colzes never sees your password.
[colzes] Using Brave (/usr/bin/brave-browser) with a fresh temporary profile.
[colzes] Logged in to UPCommons. The session is valid until 2026-…Z; a running Colzes server picks it up without a restart and renews it while it runs.
```

With Firefox, the second line is `Using Firefox (/snap/bin/firefox) with a fresh temporary profile.` The snap is run directly, not through Ubuntu's `/usr/bin/firefox` wrapper.

- The window is a clean profile: not signed in to anything, no bookmarks or extensions. Firefox may show a striped address bar or a robot icon: that's the remote-control indicator.
- Pick the UPC sign-in. Colzes types nothing into the form, and no "save password?" prompt should appear.
- Once UPCommons shows you signed in, the window closes by itself within a couple of seconds.
- `COLZES_BROWSER=chrome node dist/cli.js login` fails with `COLZES_BROWSER=chrome, but Google Chrome wasn't found on this computer. …` and exit code 1. That's correct, since you have no Chrome.

**Checks after each login:**

```sh
ls -d /tmp/colzes-login-* ~/snap/*/common/colzes-login-* 2>/dev/null      # nothing new: the temporary profile is gone
stat -c '%a %n' "$COLZES_DATA_DIR/session.json"                            # 600
node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1]))))' "$COLZES_DATA_DIR/session.json"
                                                                           # [ 'token', 'saved_at' ]  and nothing else
pgrep -af 'colzes-login' || echo "no browser left"                          # no browser left
grep -c 'eyJ' "$COLZES_LOG"                                                 # 0: no token in the terminal output
```

Then `status` (agent or `cz`) shows `session.logged_in: true` and `expires_at` about 30 minutes ahead. A Colzes server that was already running picks it up within seconds, without a restart.

**Optional:** run `node dist/cli.js login` and close the window without signing in. Expect `The browser window was closed before the login finished. Run \`colzes login\` again.`, exit code 1, and no profile left behind. Ctrl-C during a login exits with 130 and also removes the profile.

- [ ] F8a: login with the default browser (Brave).
- [ ] F8b: login with `COLZES_BROWSER=firefox`.
- [ ] F8c: temp profile gone, no browser left, `session.json` is mode 600 with only `token` and `saved_at`, no token in the output.
- [ ] F8d (optional): closing the window gives the "closed before the login finished" error.

### F9. `get_exam` with a session, the PDF resource and the cache

**9a. Restricted, with a session.** Log in first (F8). Ask again:

> Read the Colzes Exam 7dcff540-4331-481e-9ceb-a7029c809b33.

Expected: success with `title: "TERMOTÈCNIA ( Examen final 1r quadrimestre)"`, `upcommons_link: "https://hdl.handle.net/2117/463523"`, a non-empty `text` (unless it's a scan with no text), `kind: "final"`, `kind_source: "title"`, `pdf_resource_uri: "colzes://exams/7dcff540-4331-481e-9ceb-a7029c809b33/pdf"`. `status` shows `exams_cached` up by one.

**9b. A kindless Exam gets its kind from the text.** Ask:

> Read the Colzes Exam 009e426a-8c31-427e-8de8-48488e46e30a.

That's `CONTROL DE PROCESSOS (Examen, 2n quadrimestre)`, 2024, which is `kind: "unknown"`, `kind_source: "none"` in F6. After the read, `get_exam` reports either `kind_source: "text"` with a kind (if the header names one) or still `none`. Both are correct. Note which. `list_exams 240EI011` then shows the same `kind` and `kind_source` for it, and `kind_counts.unknown` drops by one if it was classified.

**9c. The PDF resource.** The PDF is the MCP resource `colzes://exams/{exam_id}/pdf` (`application/pdf`).

- Claude Code: type `@` and pick `colzes-dev:colzes://exams/7dcff540-4331-481e-9ceb-a7029c809b33/pdf`, or ask "Look at the PDF of that Exam" (the agent reads the resource). The resource list shows only downloaded Exams. The first time you open a PDF it is fetched from UPCommons (a restricted one needs a session then, even if you already read its text); later it comes from disk. Reading the URI of any Exam downloads it first if needed.
- Claude Desktop: attach it from the Colzes resources in the `+` menu.
- Terminal: `cz --method resources/list` lists one `<title>.pdf` per downloaded Exam. `cz --method resources/templates/list` shows the template `colzes://exams/{exam_id}/pdf`. `cz --method resources/read --uri colzes://exams/8998dcf7-4bbb-4ef7-8545-002647f931ed/pdf | head -c 300` shows `"mimeType": "application/pdf"` and a base64 `blob`.

**9d. The second read comes from the cache.** Ask for 7dcff540-… again. It should answer instantly with the same text. To prove no request was made, read it once more with UPCommons unreachable:

```sh
COLZES_UPCOMMONS_URL=http://127.0.0.1:9 cz --method tools/call --tool-name get_exam --tool-arg 'exam_id="7dcff540-4331-481e-9ceb-a7029c809b33"' | head -c 400
```

The text comes back, even though UPCommons can't be reached.

- [ ] F9a: restricted read works with a session.
- [ ] F9b: kindless Exam: `kind_source` after the read noted.
- [ ] F9c: PDF resource readable (in the client and/or the terminal).
- [ ] F9d: second read served from the cache (works offline).

### F10. `search_exams`

**For:** finding Exams on a topic by keyword. It searches **titles of every Exam**, but the **text only of Exams downloaded on this machine**. Every word must appear. Accents and case are ignored. A trailing `*` matches a prefix. There is no translation, so search in Catalan, Spanish and English. Results carry `list_exams`' fields plus `subject`, `snippet` (matches in `**bold**`), `matched_in` (`title` and/or `text`), and also `total_matches` and `kind_counts`. Results are capped at 50.

| Ask the agent | Tool call | Expected |
| --- | --- | --- |
| "Search Colzes for termotecnia." | `search_exams { query: "termotecnia" }` | `total_matches: 47` across 240171 and 240782, snippets like `**TERMOTÈCNIA** (Examen reavaluació)`, `matched_in: ["title"]`. The accent is ignored. |
| "Search 240171 for reavaluacio." | `search_exams { query: "reavaluacio", subject_code: "240171" }` | 3 Resits, snippet `TERMOTÈCNIA (Examen **reavaluació**)`. |
| "Search 240171 for aletes." | `search_exams { query: "aletes", subject_code: "240171" }` | 2 Exams (2019, 2021), matched in the **title**: `…dissipació **aletes** interiors`. |
| "Search 240EI011 Finals for control." | `search_exams { query: "control", subject_code: "240EI011", kind: "final" }` | 10 Finals. `kind_counts` covers every kind (final 10, partial 10, resit 4, unknown 32). |
| "Search for !!!" | `search_exams { query: "!!!" }` | Error: `The query needs at least one word (letters or digits).` |

**Cached text only.** Before any download, a topic word that's in no title finds nothing. Pick a word from the text of the Exam you read in F9a (for example a word from its first problem), then:

1. `search_exams { query: "<that word>", subject_code: "240171" }`: the read Exam is found with `matched_in` including `"text"`, and a snippet from the text.
2. An Exam you haven't downloaded with the same word in its text isn't found. After F11's sync of a Subject, the same search finds many more, by text.

**Multilingual tip.** Ask: "Find TERMOTÈCNIA Exams about convection." A good agent runs several searches, for example `convecció`, `convección`, `convection` (and maybe `convec*`), because Exams are in Catalan (24) and Spanish (21). Note whether it does.

- [ ] F10 passes: titles, accents ignored, filters, empty query error, text search only on downloaded Exams, multilingual searches.

### F11. `sync_subject`

**For:** downloading every Exam of one Subject, so `search_exams` can search all its text, offline too. PDFs are fetched when you open them. One Exam at a time, at about 2 requests per second. Each Exam costs 2 requests (3 if UPCommons' text is empty), so a large Subject takes several minutes. The result has `subject`, `downloaded`, `skipped`, `failed`, `skipped_needing_login`, `login_message`, and `exams[]` (each with `exam_id`, `title`, `access`, `outcome`, `reason`, `message`).

Use **ELECTROTÈCNIA (240761)**: 7 Exams, 1 of them open access, so it's quick.

**11a. Without a session.** Log out first (`node dist/cli.js logout`, F14). Ask:

> Download all Exams of 240761 with Colzes.

→ `sync_subject { subject_code: "240761" }`

Expected: `downloaded: 1` (the open-access `ELECTROTÈCNIA (Examen parcial 2n quadrimestre)`), `skipped: 6`, `failed: 0`, `skipped_needing_login: 6`, `login_message: "Not logged in to UPCommons. Ask the student to run \`colzes login\` in a terminal, then try again."`. Each restricted Exam has `outcome: "skipped"`, `reason: "needs_login"`, `message: "Restricted to the UPC community: needs the student's UPCommons session (see login_message)."`. Restricted Exams are skipped with no request to UPCommons.

**11b. With a session.** `node dist/cli.js login`, then ask the same again. Expected: `downloaded: 6`, `skipped: 1` (`reason: "already_cached"`), `failed: 0`, `skipped_needing_login: 0`, `login_message: null`.

**11c. Re-sync skips.** Ask the same again. Expected: `downloaded: 0`, `skipped: 7`, every Exam `reason: "already_cached"`, and an instant answer.

**11d (optional, slow). A big Subject.** `sync_subject { subject_code: "240171" }` (45 Exams). It takes minutes. Claude Code shows progress if it asks for it. If the call times out in Claude Code, start it with a longer MCP tool timeout (`MCP_TOOL_TIMEOUT=900000 claude`) and note it. Afterwards `list_exams 240171` should look like the real data dir: `kind_counts.unknown` about 14. A `failed` Exam has `reason` `no_pdf` or `upcommons` and a `message`. Syncing again retries only those.

`sync_subject { subject_code: "nope" }` gives `No Subject with code "nope". Use find_subjects to look up its code.`

- [ ] F11a: without a session, open access downloaded, restricted skipped as `needs_login`.
- [ ] F11b: with a session, the rest downloaded.
- [ ] F11c: re-sync skips everything as `already_cached`.
- [ ] F11d (optional): big Subject synced; timeout behaviour noted.

### F12. The `practice_exam` prompt

**For:** a ready-made instruction that guides your agent through the fast 2-step Practice Exam flow: call `prepare_practice_exam` once to resolve the Subject and fetch/clean recent Exams concurrently, compose and open the Practice Exam immediately with `save_practice_exam`, and (under the default `solutions: on-demand`) stream worked solutions live into each question's collapsed **Solution** panel with `add_practice_exam_solutions`. Colzes doesn't write the questions: your agent does (ADR 0002).

**Arguments** (all free text): `subject` (required: name, acronym or code), `topics` (default: the whole Subject, weighted like its Exams), `length` (default: like a typical Final), `count` (default 1, at most 5; digits or a number word such as `three` or `tres`; anything else means 1), `solutions` (default `on-demand`: questions open first in the browser, then solutions stream live into collapsed Solution panels and are saved into the HTML file on disk; `yes`, `y`, `true`, `1`, `si`, `sí`, `s`, `amb`, `con`, `with`, `inline`, `now` or `all` pass solutions inline in `save_practice_exam`; `no`, `n`, `false`, `0`, `sense`, `sin`, `without` or `none` turn them off), `format` (default `html`; `pdf`, `latex` or `tex` for a LaTeX PDF; `md` or `markdown`; anything else gives HTML).

**How to pick it:**

- **Claude Code:** type `/mcp__colzes-dev__practice_exam` followed by the arguments in order, separated by spaces: `/mcp__colzes-dev__practice_exam 240171`, or `/mcp__colzes-dev__practice_exam 240171 convecció 3-problemes 1 no pdf`. Keep each value to one word, since a space starts the next argument. If your version asks for the arguments one by one instead, use that, and note it.
- **Claude Desktop:** from the `+` menu, pick the Colzes prompt **Practice Exam**, fill in the form, and send.
- **Terminal (just to see the text):** `cz --method prompts/get --prompt-name practice_exam --prompt-args subject=240171 --prompt-args solutions=no`. The text starts `Build a Practice Exam for me from real UPC past Exams, using the Colzes tools.`, has `Subject: 240171`, and with `solutions=no` says `Solutions: do not include solutions.` Without `solutions`, it uses the default `on-demand` wording (`prepare_practice_exam` → `save_practice_exam` → `add_practice_exam_solutions`).

**Run it** for 240171 (logged in, ideally after F11d, or with a few Exams read) with the default `solutions: on-demand`. A **good answer**:

- calls `prepare_practice_exam` once with `subject` (and `topics` in Catalan, Spanish and English if asked). It resolves the Subject (applying your default School and Degree Plan), checks login locally with no HTTP requests, selects recent Exams (2–3 by default; 6–8 when `count > 1`), downloads and cleans their text concurrently, and automatically replaces cover-only scans or wrong-kind Exams (falling back to `search_exams` / `get_exam` or a PDF resource only if needed);
- writes **new** questions in the style and level of the source Exams, not a copy of one Exam;
- passes the source Exam IDs once in top-level `source_exam_ids` and cites them per question with 1-based `source_indices`, so Colzes renders every question's citations (title, year and `upcommons_link`, `https://hdl.handle.net/2117/…`) and a full source list at the end;
- calls `save_practice_exam` with concise Markdown (`body`) and omits `solution` under the default `on-demand` mode, which writes **one HTML file**, `practice-exam-240171-<today>.html` (`-2` if that exists), in `~/Colzes` by default (unless you asked for another folder), and **opens it in your browser right away**. Formulas are typeset (KaTeX; needs a connection), and citations are links. The page shows one question at a time, with a collapsed **Solution** panel under it, a timer that counts up from when you click Start, a Done box per question, and ←/→ to move. It follows your system's light or dark mode until you click the sun/moon button beside the title; from then on your choice wins and is remembered (in Chrome, Edge and Brave for every Practice Exam; in browsers that keep each file's storage apart, such as Firefox, for that file). To follow the system again, clear the browser's stored data for local files. Print is always light. Reloading keeps the time and the Done boxes; time with the page closed isn't counted. Print → Save as PDF has every question first, then the solutions, unfolded, from a new page, and the source list;
- immediately follows up in the same turn with `add_practice_exam_solutions` using the returned `exam_handle`: Colzes streams telegraphic worked solutions live into each question's collapsed **Solution** panel over a local-only (`127.0.0.1`) SSE bridge (no reload or return to chat needed) and atomically rewrites the saved HTML file on disk so reloads and offline opens have them permanently (preserving the timer, current question and Done boxes). The agent tells you the file's full path and lets you know the solutions are ready;
- answers in the language you wrote in;
- if it couldn't read enough (not logged in, nothing cached), says what's missing instead of inventing material presented as coming from real Exams.

Try it once **logged out** too. `prepare_practice_exam` returns `status: "needs_login"` with no HTTP requests; the agent should call the `login` tool directly to open the browser sign-in (or ask you to run `npx @m2gas/colzes login` in a terminal if no browser is available) instead of making up "real" questions.

- [ ] F12a: prompt found and filled in Claude Code (and/or Desktop).
- [ ] F12b: the Practice Exam cites title, year and link per question, plus a source list.
- [ ] F12c: logged out, the agent calls `login` (or asks for `npx @m2gas/colzes login`) instead of inventing material.
- [ ] F12d: the default gives one `.html` file that opens in your browser right away, with typeset formulas (root signs included), one question at a time, a working timer, folded Solution panels populated live by `add_practice_exam_solutions` (and preserved on reload), a light/dark button that survives a reload, and a clean Print → Save as PDF.
- [ ] F12g: note the time from sending the prompt to the page opening (before this change: 3.5 to 5 minutes).
- [ ] F12e: with `format` `pdf`, the agent checks for `tectonic`, `latexmk` or `pdflatex`. If it finds one, you get a `.pdf` next to its `.tex`. If not (`command -v tectonic pdflatex latexmk` prints nothing), you get the HTML file and the agent says why. Note which happened.
- [ ] F12f: with `count` `3`, you get three numbered files (`….html`, `…-2.html`, `…-3.html`), each opened, no question appears in two of them, and they draw on different source Exams where the Subject has enough.

### F13. Token renewal

**For:** the UPCommons token lasts 30 minutes. While the server runs, Colzes renews it 5 minutes before expiry and writes the fresh one to `session.json`, so you only log in again after a longer break.

**Steps:**

1. `node dist/cli.js login`, then start a Claude Code session (or keep one running) and ask "Check Colzes' status." Write down `session.expires_at` (call it T).
2. Note the token file's save time, without printing the token:
   ```sh
   node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).saved_at)' "$COLZES_DATA_DIR/session.json"
   ```
3. Keep that session open for **more than 30 minutes** (renewal happens at about T − 5 min). Then ask for `status` again.

**Expected:** `logged_in: true`, `expires_at` about 30 minutes after the renewal (so T + 25 min or so), and a later `saved_at`. With `claude --debug`, the MCP log shows `[colzes] Renewed the UPCommons session. It now expires at …`. A restricted `get_exam` still works after the original T.

**Negative check (optional):** log in, then close every client so no server runs for over 30 minutes. `status` then says `logged_in: false` and `message: "The UPCommons session expired at <T>. Ask the student to run \`colzes login\` in a terminal, then try again."`.

- [ ] F13: `expires_at` moved forward while the server ran past 30 minutes.

### F14. `colzes logout`

**For:** ending the session at UPCommons and deleting the token from your machine.

```sh
cp "$COLZES_DATA_DIR/session.json" "$HOME/colzes-old-session.json"     # only to prove the token stops working (step 3)
node dist/cli.js logout; echo "exit $?"
ls "$COLZES_DATA_DIR"                                                  # no session.json
```

**Expected:**

1. `[colzes] Logged out of UPCommons and deleted the stored session.`, `exit 0`.
2. `status` (in a running agent, without a restart): `logged_in: false`, `message: "Not logged in to UPCommons. …"`.
3. Prove UPCommons ended the session: restore the old token and try a restricted Exam you **haven't** downloaded (cached ones are served without UPCommons). Do it within the old token's 30 minutes, or the message says "expired" instead:
   ```sh
   cp "$HOME/colzes-old-session.json" "$COLZES_DATA_DIR/session.json" && chmod 600 "$COLZES_DATA_DIR/session.json"
   cz --method tools/call --tool-name get_exam --tool-arg 'exam_id="a81fc2a6-f999-4f90-98c4-657afe491a32"'
   ```
   Expected: an error containing `UPCommons no longer accepts the stored session (it may have been logged out).` If it returns text instead, DSpace's logout didn't invalidate the token: report it. Then clean up: `node dist/cli.js logout; rm -f "$HOME/colzes-old-session.json"`. That second logout should succeed, since a 401 counts as logged out.
4. `node dist/cli.js logout` again: `[colzes] Not logged in; nothing to do.`, exit 0.

- [ ] F14 passes: logout message and exit 0, no `session.json`, the old token refused by UPCommons, a second logout is a no-op.

### F15. `colzes kind-report`

**For (maintainers):** measuring how downloaded Exams got their kind (title, downloaded text, or none). It reads only the local data dir and makes no requests.

```sh
node dist/cli.js kind-report                 # counts only
node dist/cli.js kind-report --json | head   # the same counts as JSON
```

On the throwaway dir after F9 and F11 you'll see small numbers. On the **real** data dir it should match the README:

```sh
COLZES_DATA_DIR="$HOME/.local/share/colzes" node dist/cli.js kind-report
```

```
Indexed Exams: 40904. Kind from the title: 18728; from downloaded text: 41; unknown: 22135 (54.1%).
Title names no kind: 22176 (54.2%).

Downloaded Exams: 102.
  Title names no kind: 66. Classified from the text: 41 (62.1%) = final 22, partial 15, resit 4, quiz 0; still unknown: 25.
  Title names a kind: 36. The text agrees: 31, disagrees: 1 (the title wins), says nothing: 4.
```

(If the top-up added Exams, "Indexed Exams" is a bit higher.)

> [!WARNING]
> `--headers` prints the first lines of **every downloaded Exam**. Those come from restricted Exams, which are all rights reserved. Read them in your own terminal only. Don't paste them into an agent, an issue, a chat or anywhere public. Share only the counts. In the Report back block, write "headers looked right" or note an Exam id, never the header text.

```sh
node dist/cli.js kind-report --headers | less
```

Each Exam prints a line `<title>  [title: <kind>, text: <kind>[ <n>] → <kind_source>]  <id>`, then its header lines prefixed with `  | `. Spot-check for wrong kinds: a header saying "Examen final" but `text: partial`, a body word counted ("temperatura final"), or the Subject's own name counted ("CONTROL DE PROCESSOS" is not a Quiz).

- [ ] F15a: `kind-report` counts (real dir matches the README).
- [ ] F15b: `--headers` spot-check done in the terminal only; no header text shared.

### F16. `colzes build-seed` (maintainer only)

**For:** rebuilding `seed/seed.sql` from UPCommons' public API, for the Schools in `config/scope.json`. Metadata only, never PDFs.

> [!CAUTION]
> The full build harvests **live UPCommons for about 30 minutes** (410 pages of 100 Exams, every School). Without `--out` it **overwrites `seed/seed.sql` in your checkout**. You can skip F16: the seed was built and checked on 2026-11-28 (ticket 13). If you try it, use a tiny scope and a scratch output file.

Tiny scope: one Degree Plan collection (`67c9b527-55e6-4339-9596-2edb347a5947`, MÀSTER UNIVERSITARI EN AUTOMÀTICA I ROBÒTICA (Pla 2012) in the test fixtures, about 99 Exams, a single page):

```sh
mkdir -p "$HOME/colzes-seed-try"
cat > "$HOME/colzes-seed-try/scope.json" <<'EOF'
{ "label": "TRY", "scopes": [{ "id": "67c9b527-55e6-4339-9596-2edb347a5947", "description": "Màster Automàtica i Robòtica (Pla 2012)" }] }
EOF
node dist/cli.js build-seed --config "$HOME/colzes-seed-try/scope.json" --out "$HOME/colzes-seed-try/seed.sql"
git status --short seed/                     # nothing: the real seed is untouched
```

**Expected:** `[colzes] Màster Automàtica i Robòtica (Pla 2012): page 1/1, N Exams so far`, then `[colzes] Wrote /home/<you>/colzes-seed-try/seed.sql: {"exams":N,"subjects":…,"duplicatesSkipped":0,"examsWithoutSubject":…}` with N about 99. The file starts with `-- Colzes metadata seed` and `-- scope-ids: 67c9b527-…`. If the id turns out not to be that collection, N will differ: note N.

Optional: load it into its own data dir and look it up:

```sh
npx -y @modelcontextprotocol/inspector --cli -e COLZES_DATA_DIR="$HOME/colzes-seed-try/data" -e COLZES_SEED_PATH="$HOME/colzes-seed-try/seed.sql" \
  node dist/cli.js --method tools/call --tool-name find_subjects --tool-arg 'query="robotica"'
rm -rf "$HOME/colzes-seed-try"
```

Re-parsing the shipped seed's titles (offline, a few seconds, no UPCommons requests) to a scratch file:

```sh
node dist/cli.js reparse-seed --out /tmp/colzes-reparsed.sql
cmp seed/seed.sql /tmp/colzes-reparsed.sql && rm /tmp/colzes-reparsed.sql
```

**Expected:** `[colzes] Wrote /tmp/colzes-reparsed.sql: re-parsed 40904 Exam titles, 0 changed.` and `cmp` prints nothing: the committed seed already holds this parser's kinds (`-- title-parser: 2`).

- [ ] F16: skipped, or tiny-scope build OK and `seed/seed.sql` untouched.
- [ ] F16b: `reparse-seed` reports 0 changed and an identical file.

### F17. Offline behaviour

**For:** Colzes never needs UPCommons to start, list or search, and reads what's already downloaded. Here UPCommons is replaced by an address nothing listens on, `http://127.0.0.1:9`.

**Steps:**

```sh
claude mcp add colzes-offline -e COLZES_DATA_DIR="$COLZES_DATA_DIR" -e COLZES_UPCOMMONS_URL=http://127.0.0.1:9 -- node "$COLZES_REPO/dist/cli.js"
claude mcp remove colzes-dev          # so the agent only sees the offline one; add it back afterwards (1.4)
```

Start a new Claude Code session and ask:

1. "Check Colzes' status." Then again after 20 seconds.
2. "Find termotecnia." / "List the Exams of 240171." / "Find quimica inorganica avancada." (no match in the index)
3. "Read the Colzes Exam 7dcff540-4331-481e-9ceb-a7029c809b33." (downloaded in F9)
4. "Read the Colzes Exam a81fc2a6-f999-4f90-98c4-657afe491a32." (not downloaded)
5. "Download all Exams of 240761." (already synced in F11)

**Expected:**

1. The server starts at once. `top_up.state` is `running` for about 15 seconds (four retries with backoff), then `failed`, with `exams_added: 0` and `message: "Could not check UPCommons for new Exams; the index is as of the last sync. Could not reach UPCommons: TypeError: fetch failed"`. `last_sync_at` keeps the previous successful time (`null` if it never succeeded).
2. `find_subjects` and `list_exams` work exactly as in F4 and F6. The query with no match in the index tries UPCommons and, after at most 15 seconds, returns the local results (none) and a `note` that Colzes could not reach UPCommons, not an error.
3. The cached Exam's text comes back.
4. Error: `Could not download Exam "CONTROL DE PROCESSOS ( Examen final 1r quadrimestre)" from UPCommons: Could not reach UPCommons: TypeError: fetch failed`, after about 15 seconds of retries.
5. Every Exam `skipped` as `already_cached`. An Exam that needed downloading would be `failed` with `reason: "upcommons"`.

Optional: `COLZES_UPCOMMONS_URL=http://127.0.0.1:9 node dist/cli.js logout` while logged in prints `Deleted the stored session, but could not end it at UPCommons (Could not reach UPCommons: TypeError: fetch failed). It stops working by itself within 30 minutes.`, exits 1, and `session.json` is gone.

Afterwards: `claude mcp remove colzes-offline` and add `colzes-dev` back (1.4).

- [ ] F17 passes: start works, `status` shows the failed top-up, cached reads work, uncached reads fail with a clear message.

### F18. Privacy checks (ADR 0001)

**For:** checking Colzes' promises: no password, no token in any output, files only in the data dir, nothing restricted sent anywhere but your own agent.

Run these at the end, on the throwaway dir, after you've logged in at least once:

1. **No token in any output.** A UPCommons token is a JWT, which always starts with `eyJ`.
   ```sh
   grep -c 'eyJ' "$COLZES_LOG"                                                          # 0
   grep -rlaF 'eyJ' "$COLZES_DATA_DIR" --exclude=session.json                           # nothing
   grep -rlaF 'eyJ' ~/.cache/claude-cli-nodejs 2>/dev/null | grep -i colzes            # nothing (Claude Code's MCP logs, if any)
   ```
   Also look through the agent's tool results in F3, F8, F13 and F14: `status` must never contain the token.
2. **Only the token, nothing else.** `session.json` holds only `token` and `saved_at` (F8). There are no cookies, password or SSO data anywhere in the data dir.
3. **Files only in the data dir.**
   ```sh
   find "$COLZES_DATA_DIR" | sort | head -20      # colzes.sqlite(+ -wal, -shm), pdfs/<exam id>.pdf, session.json
   ls -d /tmp/colzes-login-* ~/snap/*/common/colzes-login-* 2>/dev/null     # nothing
   stat -c '%A %n' "$COLZES_DATA_DIR" "$COLZES_DATA_DIR/pdfs" "$COLZES_DATA_DIR/colzes.sqlite" "$COLZES_DATA_DIR"/pdfs/* | head
   ```
   Expect `drwx------` for the data dir and `pdfs/`, and `-rw-------` for `colzes.sqlite`, every PDF and `session.json`, whatever your umask. The server created this dir first (F1), which is the case known issue 1 was about (fixed). Nothing in the data dir should give access to group or others:
   ```sh
   find "$COLZES_DATA_DIR" -perm /077 | head      # nothing
   ```
4. **Nothing restricted goes anywhere but UPCommons and your agent.** During a sync or a `get_exam`, list the Colzes server's network connections:
   ```sh
   getent ahosts upcommons.upc.edu | head -2
   for p in $(pgrep -f "$COLZES_REPO/dist/cli.js"); do ss -tnp | grep "pid=$p,"; done
   ```
   Expect connections only to UPCommons' address on port 443. Colzes has no server of its own and no telemetry. The Exam text your agent reads does go to the agent's model provider, as part of the conversation. That's your own use through your own agent, and it's why `kind-report --headers` output must not be pasted into an agent.
5. **The password never touches Colzes.** During F8 you typed it only into `login.upc.edu` in the Colzes window. The window asked to save nothing, and Colzes printed nothing but the three lines shown.

- [ ] F18a: no token in any output or log.
- [ ] F18b: `session.json` holds only `token` and `saved_at`, mode 600.
- [ ] F18c: files only in the data dir, no temp profile left, dirs `drwx------` and files `-rw-------`.
- [ ] F18d: network connections only to UPCommons.

### F19. The default School and Degree Plan

**For:** after the first use, the agent no longer asks for your School or degree, and an ambiguous name means your Subject. Expected values were measured on the shipped seed with UPCommons at a dead port (2026-11-28).

**Reset first.** Only a data dir that never had a default counts as a first use: clearing means "don't ask me". Use a new throwaway dir: quit the client, set `COLZES_DATA_DIR` to a new folder in your shell and your client's config, and start again.

| Ask the agent | Tool call | Expected |
| --- | --- | --- |
| "List the Exams of TERMOTÈCNIA 240171." | `find_subjects` (maybe), `list_exams`, `set_default { subject_code: "240171", … }` | The Subject has 2 Schools and 3 Degree Plans, so the agent asks you **once** which are yours. With only `subject_code`, `set_default` answers `saved: false` with those options. |
| Answer "ETSEIB, GETI 2022." | `set_default { school: "ETSEIB", degree_plan: "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)" }` | `saved: true`. The agent tells you the default. (`degree_plan: "GETI"` alone gives `saved: false` and both plans.) |
| In a **new session** (or another client on the same data dir): "Find termotecnia." | `find_subjects { query: "termotecnia" }` | Only `240171`, `default.applied: true`, and a note that others match outside it. No question. |
| "Find fisica i." | `find_subjects { query: "fisica i" }` | Only `240016`, instead of 32 Subjects. |
| "Find fisica i in every School." | `find_subjects { query: "fisica i", use_default: false }` | The 32 Subjects, no `default`. |
| "Find fisica i at FIB." | `find_subjects { query: "fisica i", school: "FIB" }` | 4 FIB Subjects, first `230452 FÍSICA I`. The default isn't changed. |
| "Find EDA." | `find_subjects { query: "EDA" }` | 3 Subjects from other Schools, first `12091 ESTRUCTURA DE DADES I ALGORISMES`, `default.applied: false`, note "…Subjects from every School". |
| "Find 270204." | `find_subjects { query: "270204" }` | The FIB Subject, `applied: false`, note "exact code". The default isn't changed. |
| "Which Degree Plans are there?" | `list_degree_plans {}` | 77, with a note that they are your default School's. |
| "What's my default in Colzes?" | `status` | `default.state: "set"` with both full names. |
| Pick `practice_exam` for "termotecnia" | prompt, `find_subjects` | No question about School, degree or older plans' codes. |
| `node dist/cli.js logout`, then "What's my default?" | `status` | Still set. |
| "Change my default to FIB, Grau en Ciència i Enginyeria de Dades Pla 2017." | `set_default` with both names | `saved: true`, the new names. |
| "Clear my Colzes default." | `set_default { clear: true }` | `status` says `state: "cleared"`. "Find fisica i." gives 32 again, and the agent no longer asks for a default. |

Terminal form: `cz --method tools/call --tool-name set_default --tool-arg 'subject_code="240171"'`.

- [ ] F19 passes: asked once, applied with no question in a new session, never hides another School's Subject, changed and cleared on request, kept after logout.

### F20. The `login` MCP tool

**For:** signing in to UPCommons directly from chat, without switching to a terminal to run `npx @m2gas/colzes login`. It opens the exact same throwaway browser window (respecting `COLZES_BROWSER`, storing only the UPCommons session token in `session.json` with mode 600, deleting the temporary profile, and never seeing your password — ADR 0001).

**Steps:**

1. **Logged out:** run `node dist/cli.js logout` first, then ask the agent:
   > Log me in to UPCommons in Colzes.
   → `login {}`. Complete the UPC sign-in + 2FA in the browser window that opens.
2. **Already logged in:** ask the agent to log in again (`login {}`).
3. **Force re-login (optional):** ask the agent to force a fresh login (`login { force: true }`).

**Expected:**

1. The browser window opens, closes automatically after sign-in, and `login` returns `{ "logged_in": true, "already_logged_in": false, "expires_at": "<about 30 minutes ahead>", "message": "…" }`. The running server refreshes its session immediately (no restart needed), so `status` shows `logged_in: true` and restricted Exams work right away.
2. When already logged in, `login {}` returns immediately with **no** browser window: `{ "logged_in": true, "already_logged_in": true, "expires_at": "…", "message": "Already logged in to UPCommons (session expires at …)." }`. Passing `force: true` opens the browser even with an active session.
3. If the window is closed before sign-in finishes or no browser is available, `login` returns `logged_in: false` with a `message` that falls back to asking the student to run `npx @m2gas/colzes login` in a terminal.

Terminal form: `cz --method tools/call --tool-name login` (add `--tool-arg force=true` to force).

- [ ] F20a: logged out, `login {}` opens the browser, signs in from chat, and immediately enables restricted Exams.
- [ ] F20b: while logged in, `login {}` returns immediately with `already_logged_in: true` and no browser window (and `force: true` re-opens it).

---

## 3. Troubleshooting

Messages from the CLI start with `[colzes]` and go to stderr. Tool errors come back to the agent as an error result with the text shown.

### Server start (MCP client)

| Symptom or message | Cause | Fix |
| --- | --- | --- |
| Client shows the server as failed; `No such built-in module: node:sqlite` | Node older than 22.13 | Use Node ≥ 22.13; in Desktop, put the full path to that `node` in `"command"`. |
| Client can't start the server; `Cannot find module …/dist/cli.js` | Wrong path, or not built | `npm run build`; use the absolute path to `dist/cli.js`. |
| `No seed at <path>; starting with an empty index` (log) and `exams_indexed: 0` | `COLZES_SEED_PATH` points at a missing file | Unset it, or point it at a real seed. To redo the first start, delete the data dir. |
| `Unsupported seed format … expected 1` | The seed wasn't made by `colzes build-seed` | Use `seed/seed.sql` or rebuild with `build-seed`. |
| `top_up.state: "skipped"`, `The index has no seed to top up from; Colzes needs a seed built by \`colzes build-seed\`.` | Empty index, or a seed without `-- scope-ids:` | As above. |
| `top_up.state: "failed"`, `Could not check UPCommons for new Exams; the index is as of the last sync. …` | UPCommons unreachable, or a 5xx after retries | Nothing to do: everything else works. The next start tries again. |
| `top_up.state` always `running` | You looked through `cz`, which stops the server at once | Check `status` in a long-lived client. |
| Tool calls go to the wrong data dir (`exams_cached: 102` when you expect 0) | The Inspector ignores exported env vars | Pass `-e COLZES_DATA_DIR=…` (the `cz` helper does). |
| `Input validation error: … expected string, received number` (Inspector) | `--tool-arg key=240171` was parsed as a number | Quote: `--tool-arg 'subject_code="240171"'`. |

### Tools

| Tool | Message | Meaning and fix |
| --- | --- | --- |
| `find_subjects` | `{ "subjects": [] }` | No match. Try fewer words, the code, or no filters. |
| `set_default` | `saved: false` | Nothing was stored. `message` says why: an unclear or unknown name (pick from the options), a School and Degree Plan with no Exam in common, or a default already there (pass both names to change it). |
| `find_subjects`, `status` | `The stored default "<name>" … is no longer in the index and is ignored.` | The index was rebuilt without that name. Ask the agent to set the default again. |
| `list_exams`, `search_exams`, `sync_subject` | `No Subject with code "<x>". Use find_subjects to look up its code.` | Wrong code. Get it from `find_subjects`. |
| `list_exams`, `search_exams` | empty `exams` with a `language` filter | Use `cat`, `spa` or `eng` (or an alias like `castellà`, `english`). Unknown spellings such as `castellano` silently match nothing. |
| `search_exams` | `The query needs at least one word (letters or digits).` | The query was only punctuation. |
| `search_exams` | no hits for a topic | Only downloaded Exams are searched by text. Read Exams with `get_exam` or `sync_subject` first, and try each language. |
| `get_exam` | `No Exam with id "<x>" in the index. Get Exam ids from list_exams or search_exams.` | Wrong id. |
| `get_exam` | `Exam "<title>" is restricted to the UPC community and needs the student's UPCommons session. <reason> Ask the student to run \`colzes login\` in a terminal, then try again. …` | `<reason>` is one of: `Not logged in to UPCommons.`, `The UPCommons session expired at <time>.`, `UPCommons no longer accepts the stored session (it may have been logged out).`, `The stored UPCommons session can't be read.` Run `colzes login` (with the same `COLZES_DATA_DIR`). A running server picks it up without a restart. |
| `get_exam`, PDF resource | `UPCommons has no PDF for Exam "<title>". See <link>` | Nothing to download. Open the link. |
| `get_exam`, PDF resource | `Could not download Exam "<title>" from UPCommons: <detail>` | Network or UPCommons error (`Could not reach UPCommons: …`, `UPCommons answered <status> for <path>`). Retry later. |
| PDF resource | `Could not store the PDF of Exam "<title>".` | The data dir isn't writable. Check its permissions and disk space. |
| `sync_subject` | `reason: "needs_login"` on restricted Exams, plus `login_message` | Not a failure. `colzes login`, then sync again. |
| `sync_subject` | `outcome: "failed"`, `reason: "no_pdf"` or `"upcommons"` | See `message`. Syncing again retries only the failed ones. |
| `sync_subject` | the call times out in the client | Big Subjects take minutes. Raise the client's tool timeout (Claude Code: `MCP_TOOL_TIMEOUT`, in ms), or sync again: finished Exams are skipped. |

### `colzes login`

| Message | Fix |
| --- | --- |
| `Could not find a browser for the login window. Install Google Chrome, Brave or Firefox, or set COLZES_BROWSER …` | Install one, or set `COLZES_BROWSER`. |
| `COLZES_BROWSER=<name>, but <Browser> wasn't found on this computer. …` | That browser isn't installed (on your machine: `chrome`). Use `brave`, `firefox`, or a path. |
| `COLZES_BROWSER=<value> is neither a browser name (\`chrome\`, \`brave\`, \`firefox\`) nor an executable file. …` | Typo, or the path isn't executable. |
| `Could not start <Browser> at <path>: <detail>. Run \`colzes login\` again, or choose another browser with COLZES_BROWSER …` | The browser didn't start (detail includes its last stderr lines). Try the other browser. |
| `UPCommons did not accept the session found in the browser yet; still waiting for the login to finish.` | Informational. Finish signing in. |
| `The browser window was closed before the login finished. Run \`colzes login\` again.` (exit 1) | You closed the window. Run it again. |
| `No UPCommons login within 10 minutes. Run \`colzes login\` again.` (exit 1) | Too slow, or the sign-in never completed. Run it again. |
| The window never closes after you're signed in | UPCommons didn't write the token where Colzes reads it (`dsAuthInfo`). Report it, with the browser used. |

### `colzes logout`, renewal and the rest

| Message | Meaning |
| --- | --- |
| `Logged out of UPCommons and deleted the stored session.` (exit 0) | Done. |
| `Not logged in; nothing to do.` (exit 0) | No `session.json` in this data dir. Check `COLZES_DATA_DIR`. |
| `Deleted the stored session, but could not end it at UPCommons (<reason>). It stops working by itself within 30 minutes.` (exit 1) | Deleted locally. UPCommons wasn't reachable. |
| `Could not renew the UPCommons session (<detail>); retrying later.` (server log) | Temporary. Retries a minute later. |
| `UPCommons no longer accepts the stored session; the student needs to run \`colzes login\` again.` (server log) | Logged out elsewhere, or revoked. Log in again. |
| `Unknown command "<x>".` plus the usage (exit 2) | Commands: none (serve), `serve`, `login`, `logout`, `build-seed`, `kind-report`, `help`. |
| `build-seed`: a zod error, or `ENOENT … scope.json` | Bad or missing `--config` file. It needs `label` and `scopes: [{ id: <uuid> }]`. |

---

## Report back

Copy this block, fill it in, and paste it to the agent. Write PASS, FAIL or SKIP, plus notes: what you saw if it differs from the manual, any error text, and the client used (Code/Desktop/terminal). **Never paste a token, `session.json`, `--headers` output or Exam text.**

```text
Colzes manual run: <date>, commit <git rev-parse --short HEAD>, Node <node --version>
Clients: Claude Code <version> / Claude Desktop <version or n/a>

Setup  build + help ..................... :
Setup  Claude Code registration ......... :
Setup  Claude Desktop registration ...... :
F1   first start and seed load .......... :
F2   background top-up .................. :
F3   status (index + session) ........... :
F4   find_subjects ...................... :
       code / fragment / accents / acronym / school+degree_plan / no match / live (Programació 1):
F5   list_degree_plans .................. :
F6   list_exams ......................... :
       years / kind / language / kind_counts / kind_source / cached:
F7   get_exam without session ........... :
       open access / restricted message / unknown id:
F8   colzes login ....................... :
       Brave default / Firefox / profile gone + session.json keys + mode / closed window:
F9   get_exam with session .............. :
       restricted read / 009e426a kind_source after read = <text|none> / PDF resource / cache offline:
F10  search_exams ....................... :
       titles + accents / filters / text only when downloaded / multilingual (agent searched: …):
F11  sync_subject ....................... :
       no session (downloaded/skipped) = <x>/<y> / with session / re-sync / big Subject + timeout:
F12  practice_exam prompt ............... :
       how picked in Code / Desktop / citations per question / logged-out behaviour:
F13  token renewal ...................... :
       expires_at before → after:
F14  colzes logout ...................... :
       old token refused by UPCommons: yes/no
F15  kind-report ........................ :
       real dir counts match README: yes/no / --headers spot-check: <ok or exam ids>
F16  build-seed ......................... :
       skipped / tiny scope N = <n>:
F17  offline ............................ :
       top_up failed message / cached read / uncached error:
F18  privacy ............................ :
       eyJ count = <n> / session.json keys + mode / data dir + pdf modes = <…> / connections = <…>
F19  default School and Degree Plan ..... :
       asked once / next use no question / other School found / change + clear:
F20  login MCP tool ..................... :
       logged out → browser sign-in / already_logged_in fast path / force:

Anything else:
```

---

## Known issues found while writing

Found while checking the docs against the code on `docs/users-manual`. Nothing was changed then: these are for later threads. Items 1 and 5 have since been fixed.

1. **Fixed (`fix/data-dir-permissions`): the data dir and downloaded Exams were readable by other local users.** Everything Colzes writes under the data dir now goes through `src/private-files.ts` (dirs 0700, files 0600, whatever the umask), and every start tightens an existing install. See the decision log, 2026-11-28 · Fix: data dir permissions. The original report: the decision log (2026-11-28 · Ticket 06) says "The data dir is created 0700 if missing", but only `writeSessionToken` creates it with 0700. `Store.open` (`src/store/store.ts`) runs first on a normal install (the MCP client starts the server before any `colzes login`), and calls `mkdirSync(dataDir, { recursive: true })` with the default mode. With umask 0002 that gives `drwxrwxr-x` for the data dir and `pdfs/`, `-rw-rw-r--` for the PDFs, and `-rw-r--r--` for `colzes.sqlite`, which holds the cached text. Seen on a throwaway dir created by the server. The maintainer's real dir is protected only because `colzes login` happened to create it first (`drwx------`). Inside it, `pdfs/` is still `drwxrwxr-x` and the PDFs `-rw-rw-r--`. On a shared machine with a server-created dir, other users could read restricted Exams, against ADR 0001's "cached only on their machine" for that student. `session.json` itself is 0600.
2. **Ticket 07's manual check runs against the real data dir and passes Subject codes as numbers.** It does `export COLZES_DATA_DIR="$(mktemp -d)"` and then calls `npx @modelcontextprotocol/inspector --cli node dist/cli.js …`. The Inspector doesn't forward the shell's environment to the server, so those calls (steps 2, 3, 6, 9) used `~/.local/share/colzes`. Checked: an exported `COLZES_DATA_DIR` gave `exams_cached: 102` and `logged_in: true` from the real dir. They need `-e COLZES_DATA_DIR=…`. Its `--tool-arg subject_code=240016` is parsed as a number and rejected (`expected string, received number`). It needs `'subject_code="240016"'`. (`.scratch/colzes-mvp/issues/07-login-logout-browser-flow.md`.) While checking this, one Inspector call started a server on the real data dir. It made the usual start-up top-up request to UPCommons and was stopped mid-top-up, so the real dir's stored `top_up` reads `running` until the next start overwrites it. Nothing else changed there.
3. **`colzes login` says it's opening a browser before it has found one.** `login()` logs `Opening a browser window at …` before `browser.open()` runs detection, so a bad `COLZES_BROWSER` prints "Opening a browser window…" and then the "wasn't found" error. Cosmetic. (`src/session/login.ts`)
4. **An unknown `language` value silently matches nothing.** `list_exams` and `search_exams` map a few aliases (`castellà`, `español`, `english`, …) but not, for example, `castellano`, `catalán` or `inglés`. Any other value returns an empty list with no hint, while the description says only `"cat", "spa" or "eng"`. An error or a note listing the accepted codes would help the agent. (`LANGUAGE_ALIASES` in `src/tools/list-exams.ts`)
5. **Fixed on `feat/fuzzy-find-subjects`: `find_subjects` didn't rank an exact name match first.** It now ranks by tier (code, name, acronym, prefix, words, fragment, fuzzy) and reports each result's `match`; F4 shows the new order. Original report: `fisica i` returns `ASTROFÍSICA I COSMOLOGIA` before the three `FÍSICA I` Subjects, and lists `FÍSICA II` among them. That matches the documented order (exact code, then acronym, then name), but an exact-name tier would read better. (`Store.findSubjects`)
6. **The README's `npx -y colzes` instructions don't work yet.** Ticket 11 is `ready-for-human`: `version` is still `0.0.0` and the package hasn't been published. Until then, only the checkout setup in this manual works. (`README.md`, Install and Connect your agent)
7. **Ticket 07 is still `ready-for-human`.** Its last box ("Verified manually with a real UPC account") was in effect done when the maintainer logged in to measure ticket 12. F8 and F14 here cover its manual check, so the ticket can be closed from this manual's report.
8. **`build-seed` without `--out` overwrites the seed inside the package.** That's intended for `npm run build-seed` in a checkout, but `colzes build-seed` from an npm install would write into the installed package's `seed/`. The usage text doesn't say where the default output goes. (`src/main.ts`, `DEFAULT_SEED_PATH`)
9. **Won't fix (maintainer, 2026-11-28): a typo that is also the start of a real word matches that word.** Found on `ticket/13-all-schools-seed`: with every School, the typo "fisca" no longer finds FÍSICA. Five Terrassa Subjects named `GESTIÓ FISCAL, MERCANTIL, COMUNITÀRIA I FINANCERA` match "fisca" as a word start (`match: "words"`). Fuzzy matching runs only when the other tiers find fewer than 5 Subjects (`FUZZY_WHEN_FEWER_THAN`), so the FÍSICA guesses never appear. On the ETSEIB-only seed the same query gave 10 `fuzzy` FÍSICA results. A larger index makes this more likely for any short typo that happens to start a real word. Possible fix: also run the fuzzy tier when no strict match is better than `words`. Not changed in ticket 13, because ticket 14's live lookup triggers on "only fuzzy results" and the two should be decided together. (`src/store/subject-match.ts`)
