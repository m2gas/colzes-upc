# 10: Practice-exam prompt

**What to build:** An MCP prompt, "practice exam", that the student picks in their agent with Subject, topics, length and whether to include solutions. It tells the agent how to use Colzes' tools to gather source Exams, to search in Catalan, Spanish and English, to compose the Practice Exam itself (ADR 0002), and to cite which Exams each question came from.

**Blocked by:** 03, 05

**Status:** done

- [x] Prompt registered with arguments: Subject, topics, length, solutions yes/no.
- [x] Rendered prompt references the actual tool names and the citation requirement.
- [x] Tested by fetching the prompt through the MCP client.

## Comments

Done on `ticket/10-practice-exam-prompt`. Notes:
- Prompt `practice_exam` (title "Practice Exam"), arguments `subject` (required), `topics`, `length`, `solutions` (all free-text strings, as MCP prompt arguments are). `solutions` defaults to yes; "no", "n", "false", "sense", "sin", "without"… turn it off.
- Wording lives in `src/prompts/practice-exam-text.ts` (a pure function of the student's choices); registration in `src/prompts/practice-exam.ts`; registry `PROMPTS` in `src/prompts/index.ts`, looped over in `src/app.ts` right after `TOOLS`. New prompt: one file plus one line there.
- The prompt names `find_subjects`, `list_exams` (with `kind_counts` and the `unknown` warning), `search_exams` (cached text only: read with `get_exam`, then search again), `get_exam` (PDF resource, `colzes login` for restricted Exams) and `status`. It asks for Catalan/Spanish/English searches, says the agent composes the Practice Exam itself (ADR 0002), and requires a citation (title, year, `upcommons_link`) after each question plus a final source list.
- Tests (`test/practice-exam-prompt.test.ts`) fetch the prompt through the MCP client. They check that the tools it names exist in `listTools`, except `search_exams`, which ticket 08 is building; when 08 merges, add `search_exams` to that list. The tests never call `search_exams`.
- Not done: argument completion (`completable` for `subject` from `find_subjects`), and mentioning `sync_subject` (ticket 09) in the prompt; add it to step 3/4 when 09 lands.
