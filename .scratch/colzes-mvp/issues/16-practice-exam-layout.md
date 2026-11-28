# 16: A better-looking Practice Exam page

**What to build:** The HTML page `save_practice_exam` writes (`src/practice-exam-page.ts`) works but looks plain. Make it beautiful. The maintainer picks the layout from **5 different ones** shown to them.

**Blocked by:** none (the page comes from ADR 0003)

**Status:** done

## Phase 1: show 5 layouts, then stop

- [x] 5 layouts that really differ (structure, typography, where solutions and citations go, spacing, use of colour), not one layout in 5 palettes. At least one is close to a real printed exam paper, and at least one is made for solving on screen. Each has a short name and one line on who it suits.
- [x] All 5 show the same realistic invented Practice Exam in Catalan, rendered as `renderPracticeExam` would: 4 questions with marks, inline and display formulas, an inline SVG diagram, a table, a code block, sub-questions, one long question, collapsed solutions with multi-line maths, citations and a source list. Invented content and invented source titles only: no real or restricted Exam text.
- [x] Shown to the maintainer in the thread, all 5 easy to compare, plus a standalone `.html` file per layout they can open and print. Mockups aren't committed to the repo.
- [x] Stop and ask which one. Mixing parts of several is fine. Build nothing until they answer.

## Phase 2: build the chosen one

- [x] The chosen layout replaces the current one in `src/practice-exam-page.ts`. One layout, no theme option, unless the maintainer asks for it.
- [x] `save_practice_exam`'s inputs don't change, and the agent writes no more than now: the layout must cost it no extra output.
- [x] Kept: the CSP with the per-file nonce (no new external origins; scripts only ours and KaTeX's), escaping, collapsed solutions that open for printing, linked citations, the source list, the "not an official UPC Exam" note, ca/es/en labels, pinned KaTeX, the page still readable when the CDN is unreachable.
- [x] Doesn't look like an official UPC document: no UPC logo, crest or branding.
- [x] Works at phone width with no sideways page scroll, in print (A4, questions not split where they fit), with many or very long questions, without marks, without solutions, and by keyboard. Text contrast at WCAG AA. Dark mode, if the layout has it, includes diagrams and formulas.
- [x] Checked in a headless browser: screen, phone width and print to PDF.
- [x] Tests updated, README and manual only where they describe the look, and a decision-log section (including the 5 layouts and which was chosen).

## Comments

**2026-11-28, `ticket/16-practice-exam-layout`:** done. 5 mockups shown (Full d'examen, Escriptori, Marge, Quadern, Dues cares); the maintainer chose 2, Escriptori ("i like that there's a timer"). Built in `src/practice-exam-page.ts`, inputs unchanged. Checked in headless Brave with invented content: desktop, 390 px, dark, print to PDF, keyboard, reload, 30 questions and one very long one, no marks, no solutions, CDN blocked, scripts off. Not checked: Firefox, Safari, Windows and Mac fonts, or a run with a real agent.
