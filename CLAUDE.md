# Colzes (upc-mcp-server)

Unofficial, student-made local MCP server that lets AI agents search and read UPC past exams from UPCommons, so students can build Practice Exams. Read `GLOSSARY.md` and `docs/adr/` before working.

## Decision log

Before committing, append a section to `docs/decision-log.md` listing every decision this thread made (what, why, where), following the format at the top of that file. Include decisions that look small. Never rewrite earlier entries; add a new one that supersedes them.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files under `.scratch/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), recorded as a `Status:` line in each issue file. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
