# 17: Light/dark button on the Practice Exam page

**What to build:** A button on the Practice Exam page (`src/practice-exam-page.ts`) that switches between light and dark. Asked for by the maintainer; today the page only follows the system.

**Blocked by:** 16

**Status:** ready-for-agent

- [ ] Until the student clicks, the page follows the system, including when the system changes while it's open. A click switches to the other mode at once, and the choice wins over the system in both directions.
- [ ] The choice is remembered across reloads, without the page flashing the wrong mode while loading. If storage is blocked the button still works.
- [ ] It fits the layout without crowding the title, timer or bottom bar, at desktop and 390 px, with a clear icon, a ca/es/en label that says what it does, keyboard focus and a screen-reader name. Without the page's script there is no button and the page follows the system.
- [ ] Everything dark mode does today works in both ways of getting there: variables, diagrams on a white plate, images, and the rules for agent-written colours and backgrounds. No duplicated rule set that can drift apart. Native controls and scrollbars match (`color-scheme`).
- [ ] Print is always light, whatever the choice.
- [ ] No new external origins, no inline handlers, CSP and nonce as they are, `save_practice_exam`'s inputs unchanged, agent output unchanged.
- [ ] Checked in a headless browser: system light and dark × no choice, light and dark; reload; storage blocked; print to PDF; 390 px. Contrast at least WCAG AA in each.
- [ ] Tests, README, manual and a decision-log section.

## Comments
