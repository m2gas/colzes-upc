/**
 * The text of the "practice_exam" prompt: what the student's agent reads when
 * the student picks it. Edit the wording here; registration lives in
 * `practice-exam.ts`. Use the Glossary's terms (Exam, Practice Exam, Final,
 * Partial, Resit, Quiz, Subject) and the tools' real names: a test checks them.
 */

export interface PracticeExamChoices {
  /** Subject as the student wrote it: name, acronym or official code. */
  subject: string;
  topics?: string;
  length?: string;
  solutions: boolean;
}

const has = (s: string | undefined): s is string => s !== undefined && s.trim() !== "";

export function practiceExamText({ subject, topics, length, solutions }: PracticeExamChoices): string {
  const topicsLine = has(topics)
    ? `Topics to cover: ${topics.trim()}.`
    : "Topics to cover: every topic of the Subject, weighted roughly as its past Exams weight them.";
  const lengthLine = has(length)
    ? `Length: ${length.trim()}.`
    : "Length: about the length of a typical Final of this Subject; judge it from the source Exams.";
  const solutionsLine = solutions
    ? "Solutions: include a worked solution for every question, in a separate section after all the questions, " +
      "so the student can attempt the Practice Exam first. When a source Exam includes solutions " +
      "(includes_solutions in list_exams), check yours against it."
    : "Solutions: do not include solutions. The student will ask for them later if they want them.";

  return `Build a Practice Exam for me from real UPC past Exams, using the Colzes tools.

Subject: ${subject.trim()}
${topicsLine}
${lengthLine}
${solutionsLine}

How to gather source Exams:

1. Resolve the Subject with find_subjects (it matches a name, an acronym or the official code). If several Subjects match (the same course under different codes in different Degree Plans, or similar names in different Schools), show me the candidates and ask which one I mean, and whether to include older plans' codes too. Don't guess.
2. List its Exams with list_exams, using the Subject's code. Prefer recent years. Kinds are Final, Partial (often numbered), Resit and Quiz (including what Subjects call a "Control"). About 75% of Exams have no kind in their title (it names only the term), so Colzes reads their kind from the downloaded text when it can; kind_source says whether a kind came from the title, the text, or neither ("none", kind "unknown"). To classify more of a Subject's Exams, download it with sync_subject. Check kind_counts: when many are still unknown, list without the kind filter and judge each Exam from its original title, year and content instead of trusting the filter.
3. Find Exams that cover the topics with search_exams. It searches titles plus only the cached text of Exams already downloaded on this machine, so a miss doesn't mean no Exam covers the topic: read promising Exams with get_exam first, or download the whole Subject with sync_subject (it takes a while: about 2 requests per second), then search again. Search in Catalan, Spanish and English (most UPC Exams are in Catalan or Spanish), with several wordings per topic, e.g. "cinemàtica", "cinemática", "kinematics".
4. Read the chosen Exams with get_exam. Read the PDF resource it links when formulas, diagrams or circuits matter, since extracted text can garble them. Restricted Exams need a UPCommons session: if get_exam says one is missing or expired, tell me to run \`colzes login\` in a terminal and then carry on. Open-access Exams never need it. You can check whether I'm logged in with status.

How to compose it:

- Compose the Practice Exam yourself from what you read. Colzes only finds and serves Exams; it doesn't write questions. Write new questions in the style, level and format of the source Exams (adapt, combine or vary them; don't just copy one Exam whole), and match the language I'm writing to you in unless I ask otherwise.
- Cite your sources. After each question, name the Exam(s) it was based on: their title, year and upcommons_link (from get_exam). End with a list of every source Exam you used.
- If you couldn't read enough Exams (none cached, restricted without a session, too few on these topics), tell me what you found and what's missing instead of filling gaps with made-up material presented as coming from real Exams.`;
}
