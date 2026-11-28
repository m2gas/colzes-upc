<img src="assets/icon.svg" width="64" height="64" alt="">

# Colzes

**Colzes is an unofficial, student-made MCP server that lets your AI agent search and read UPC past Exams from [UPCommons](https://upcommons.upc.edu), so it can build Practice Exams for your Subjects.**

It runs on your own computer. Your agent (Claude Code, Claude Desktop, Cursor or any other MCP client) connects to it and can:

- find a **Subject** by name, acronym or official code, and see which **Degree Plans** and **Schools** it belongs to;
- list a Subject's **Exams** with year, kind (**Final**, **Partial**, **Resit**, **Quiz**), language and whether solutions are included;
- read an Exam's text, or look at the original PDF when it has diagrams or formulas;
- search the Exams you've downloaded by keyword;
- compose a **Practice Exam** from them, citing the Exams each question is based on.

The first release covers ETSEIB: 7,698 Exams across 629 Subjects and 79 Degree Plans.

> [!IMPORTANT]
> **Colzes is unofficial and is not affiliated with, endorsed by, or run by the Universitat Politècnica de Catalunya (UPC).** It is a student project. See [Privacy, data and licences](#privacy-data-and-licences).

## Requirements

- **Node.js 22.13 or newer** (`node --version`). Colzes uses Node's built-in SQLite.
- A **UPC account**, to read Exams. Almost every Exam (7,694 of 7,698 at ETSEIB) is restricted to the UPC community. Searching and listing work without one.
- **Google Chrome or Microsoft Edge**, for the `colzes login` window.

## Install

You don't need to install anything by hand. Your MCP client starts Colzes with `npx`, which downloads it on first use:

```sh
npx -y colzes
```

On its own, that command just waits for an MCP client on stdin and stdout, so you'll normally put it in your client's configuration (below) instead of running it.

On first start, Colzes loads the Exam metadata that comes with the package, so it works right away with no long sync. On each later start, it fetches only the Exams added to UPCommons since then.

## Connect your agent

### Claude Code

```sh
claude mcp add colzes -- npx -y colzes
```

Add `--scope user` to have it in every project.

### Claude Desktop

Open *Settings → Developer → Edit Config* and add Colzes to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "colzes": {
      "command": "npx",
      "args": ["-y", "colzes"]
    }
  }
}
```

Restart Claude Desktop. If it can't find `npx` on Windows, use `"command": "cmd"` with `"args": ["/c", "npx", "-y", "colzes"]`.

### Cursor

Add the same block to `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

```json
{
  "mcpServers": {
    "colzes": {
      "command": "npx",
      "args": ["-y", "colzes"]
    }
  }
}
```

### Other MCP clients

Any client that can start a local stdio server works: the command is `npx`, and the arguments are `-y colzes`.

## Log in to UPCommons

To read restricted Exams, sign in once from a terminal:

```sh
npx colzes login
```

A browser window opens at UPCommons. Sign in there with your usual UPC account, through UPC's own login page (`login.upc.edu`), including the two-factor step. When you're in, Colzes keeps only the **UPCommons session token**, closes the window and deletes that browser profile.

- **Colzes never sees, asks for or stores your password.** You type it into UPC's page, not into Colzes.
- The UPC single sign-on cookies aren't kept, so the stored token can't open your UPC email or intranet.
- The token lasts 30 minutes, and Colzes renews it while the server is running. After a longer break, your agent will tell you to run `npx colzes login` again.
- A server that is already running picks up a new login or logout without a restart.
- By default Colzes uses Google Chrome, then Microsoft Edge. To use another Chromium-based browser, set `COLZES_BROWSER` to its executable path.

To end the session and delete the token from your computer:

```sh
npx colzes logout
```

You don't need to log in to search Subjects or list Exams. Only reading a restricted Exam needs a session. The few open-access Exams are always readable.

## Tools

These are the tools Colzes gives your agent. You don't call them yourself; just ask your agent in plain language ("find the last five years of Física I Finals").

| Tool | What it does |
| --- | --- |
| `find_subjects` | Finds Subjects by name (accents and case don't matter), acronym or official code. Each result shows the Subject's Degree Plans, Schools and number of Exams. You can filter by School or Degree Plan. |
| `list_degree_plans` | Lists the Degree Plans with their number of Exams, so the agent can match "GETI 2022" to the right one. |
| `list_exams` | Lists a Subject's Exams with year, kind, Partial number, language, whether solutions are included, access (open or restricted), whether it's downloaded, and a UPCommons link. You can filter by years, kind and language. |
| `search_exams` | Keyword search over Exam titles and the text of the Exams you've downloaded. The agent searches in Catalan, Spanish and English. |
| `get_exam` | Reads an Exam: downloads it the first time, then serves it from your computer. Returns the text and a link to the original PDF. |
| `sync_subject` | Downloads every Exam of one Subject, so you can study offline and search all of it. |
| `status` | Whether you're logged in and until when, how fresh the index is, and how many Exams are indexed and downloaded. |

The kind (Final, Partial, Resit or Quiz) is read from each Exam's title. Many UPCommons titles don't say the kind. At ETSEIB, 75% of titles only give the term, such as "(2n quadrimestre)", so those Exams have kind `unknown`. Filtering by "Final" would hide them, which is why `list_exams` always reports how many are `unknown`, and the agent can look at the original titles.

## The Practice Exam prompt

Colzes also offers a **Practice Exam** prompt (`practice_exam`). In clients that show MCP prompts (often as a `/` command), pick it and fill in:

- **subject** (required): name, acronym or code;
- **topics**: what to focus on. The default is the whole Subject, weighted like its Exams;
- **length**: for example "3 problems" or "like a Final". The default is a typical Final;
- **solutions**: yes or no. The default is yes, in a separate section after the questions.

The prompt guides your agent through finding the Subject, picking and reading Exams, and composing the Practice Exam. Each question cites the Exams it was based on (title, year and UPCommons link). Your agent writes the Practice Exam itself: Colzes needs no AI API key and never generates or grades anything.

## Privacy, data and licences

- **Unofficial.** Colzes is a student project, not affiliated with UPC. UPCommons is UPC's repository; Colzes only uses its public API and, after you log in, the access your own account already has in a browser.
- **No passwords.** Colzes never handles your UPC password. It stores only a 30-minute UPCommons session token, in a file only your user can read, and `colzes logout` deletes it.
- **Restricted Exams stay on your computer.** Exams are downloaded with your own session and cached only in your local data folder. Colzes has no server of its own and sends Exams nowhere. Your agent sees an Exam only when it reads it.
- **Exam PDFs are not ours to share.** Exams in UPCommons remain **all rights reserved** ("Tots els drets reservats") by their authors and UPC. Use them for your own study, and don't redistribute them.
- **Metadata is CC0.** The Exam metadata shipped with Colzes (titles, Subjects, Degree Plans, dates) comes from UPCommons' public API, where it is published under CC0.
- **Colzes' code is MIT-licensed** ([LICENSE](LICENSE)). The MIT licence covers the code only, not the Exams.
- **Polite to UPCommons.** Colzes sends one request at a time, at most about two per second, with a user-agent that identifies it.

### Where your data lives

Your index, downloaded Exams and session token live in one folder:

| OS | Folder |
| --- | --- |
| Linux | `$XDG_DATA_HOME/colzes`, or `~/.local/share/colzes` |
| macOS | `~/Library/Application Support/colzes` |
| Windows | `%LOCALAPPDATA%\colzes` |

Set `COLZES_DATA_DIR` to use another folder. Deleting the folder removes everything Colzes stored. The index comes back from the bundled metadata on the next start.

## Development

```sh
git clone https://github.com/m2gas/upc-mcp-server.git
cd upc-mcp-server
npm install        # also builds dist/
npm test           # vitest, against a stub of UPCommons; never touches the real site
npm run typecheck
```

Before working on the code, read `CLAUDE.md`, `GLOSSARY.md`, `docs/adr/` and `docs/decision-log.md`.

To point an MCP client at your checkout, use `node /path/to/upc-mcp-server/dist/cli.js` as the command.

### Rebuilding the metadata seed (maintainers)

`seed/seed.sql` is the Exam metadata shipped with the package. It's a plain SQL text file, so changes show up in git diffs. To rebuild it from UPCommons' public API for the Schools in `config/scope.json`:

```sh
npm run build-seed
```

This takes about 10 minutes for ETSEIB (77 pages of 100 Exams, throttled). It downloads metadata only, never PDFs. To add a School, add its UPCommons community to `config/scope.json` and rebuild.
