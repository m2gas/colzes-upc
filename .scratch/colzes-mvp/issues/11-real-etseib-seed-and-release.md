# 11: Real ETSEIB seed + release

**What to build:** Colzes is installable and useful for real. The seed builder runs against live UPCommons (throttled) to produce the real ETSEIB seed, which is committed and shipped. The package runs via `npx colzes`, and the README explains setup for common MCP clients, `colzes login`, and states clearly that Colzes is unofficial, not affiliated with UPC, never handles passwords, and keeps restricted Exams only on the student's machine.

**Blocked by:** 03, 04

**Status:** ready-for-agent

- [ ] Real ETSEIB seed built from the public API and committed; counts sanity-checked (~7,698 Exams).
- [ ] `npx colzes` starts the server; `npx colzes login` runs the CLI.
- [ ] README: install, MCP config examples, login, unofficial disclaimer, data/privacy notes.
