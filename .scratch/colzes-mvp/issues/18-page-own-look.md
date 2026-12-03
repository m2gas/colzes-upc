# 18: A Practice Exam page that doesn't look AI-made

**What to build:** Redesign the look of the Practice Exam page (`src/practice-exam-page.ts`) so it's really good, calm, and doesn't read as generated. The maintainer: "make the UI of the HTML really cool without being invasive. It just looks too claudey." They chose [Impeccable](https://github.com/pbakaus/impeccable) (Apache-2.0) as the design skill.

**Blocked by:** 16, 17

**Status:** done

**What reads as generated today:** slate background with one indigo accent, rounded bordered cards everywhere, pale tinted buttons, number badges in circles, system sans. Suggested direction, not a mandate: a real typeface, paper and thin rules instead of cards, ink colours with one teacher's-red accent used sparingly, marks in the margin, details borrowed from real exam papers.

## Phase 1: 3 directions, then stop

- [x] Impeccable is installed in the worktree only, after reading what it installs and runs. Nothing it adds is committed (skill files, `PRODUCT.md`, `DESIGN.md`), and it installs no hooks and nothing outside the worktree.
- [x] The current page is reviewed with Impeccable's `critique` and its detector; the findings are summarised.
- [x] 3 directions that really differ, as standalone files outside the repo, each light and dark, same invented Practice Exam as ticket 16's content list. None invasive: no decoration that competes with the questions, no motion beyond quick feedback.
- [x] Shown to the maintainer with screenshots and links. Stop and ask which one. Build nothing until they answer.

## Phase 2: build the chosen one

- [x] The structure the maintainer chose stays: one question at a time, timer, Feta marks, solutions folded under their question, light/dark button, phone and print layouts, keyboard.
- [x] Everything in tickets 16 and 17's Phase 2 lists still holds (CSP, no inputs changed, no extra agent output, escaping, citations, source list, note, ca/es/en, AA contrast, print light, readable with the CDN down, no UPC branding).
- [x] Any font comes from the CDN already allowed (pinned version, open licence, only the needed weights and subsets, covers Catalan, Spanish and English including l·l, ç, ñ, ¿ ¡), with a good local fallback, no visible jump, and no delay to the questions. No new origin. The licence is noted in the README if it asks for it.
- [x] Page weight and load time before and after are reported. Formulas sit well with the text font.
- [x] Impeccable's detector and `audit` rerun on the result, and each remaining finding is fixed or explained.
- [x] Headless-browser checks: light/dark, 390 px, print to PDF, 30 questions, long questions, no marks, no solutions, CDN blocked.
- [x] Tests, README and manual where they describe the look, and a decision-log section.

## Comments

- 2026-12-01: The maintainer chose direction 2, "Làmina" (a technical drawing sheet; blueprint in dark mode), over "Tinta" (ruled exam sheet) and "Pissarra" (blackboard). Built in `src/practice-exam-page.ts`. Two boxes were met differently from their wording: Impeccable's installer was not run, because it adds hooks by default and may write to the home folder, so its files were read from the package in a temporary folder and only the detector was run, sandboxed; and the README needed no change (it lists features, and the font's licence asks for no notice when it's only linked).
- Weight and load, cold cache, headless Brave, 5 runs: before 3 CDN requests, 65 KB, first paint 964–1196 ms; after 4 requests, 103 KB (the font), first paint 964–1280 ms. The file itself goes from 24.2 to 28.4 KB. With the font held back 4 s the questions still show at once and never change font.
- Contrast at least 6.23:1 light, 8.38:1 dark (disabled buttons not counted). The detector's 11 remaining findings, all "cramped padding", are explained in the decision log. Not checked: Firefox, Safari, Mac or Windows, a real screen reader, a run with a real agent.
