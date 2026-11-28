/**
 * The text of the "practice_exam" prompt: what the student's agent reads when
 * the student picks it. Edit the wording here; registration lives in
 * `practice-exam.ts`. Use the Glossary's terms (Exam, Practice Exam, Final,
 * Partial, Resit, Quiz, Subject) and the tools' real names: a test checks them.
 */

/** How the agent hands the Practice Exam to the student. */
export const PRACTICE_EXAM_FORMATS = ["html", "pdf", "markdown"] as const;
export type PracticeExamFormat = (typeof PRACTICE_EXAM_FORMATS)[number];

export interface PracticeExamChoices {
  /** Subject as the student wrote it: name, acronym or official code. */
  subject: string;
  topics?: string;
  length?: string;
  solutions: boolean;
  format: PracticeExamFormat;
  /** How many distinct Practice Exams to build (1 to MAX_PRACTICE_EXAMS). */
  count: number;
}

/** More than this and the source Exams run out of material to vary, and the agent's context fills up. */
export const MAX_PRACTICE_EXAMS = 5;

/** Pinned so every Practice Exam renders the same; loaded from a CDN, so formulas need a connection. */
const KATEX = "https://cdn.jsdelivr.net/npm/katex@0.16.11/dist";

/** File name without extension; numbered when the student asked for several Practice Exams. */
const fileStem = (count: number) => `practice-exam-<subject code>-<YYYY-MM-DD>${count > 1 ? "-<n>" : ""}`;

/** One self-contained page the student opens with a double click (the default). */
function htmlDelivery(solutions: boolean, count: number): string {
  const HTML_FILE = `${fileStem(count)}.html`;
  const each = count > 1 ? `one self-contained HTML file per Practice Exam, named \`${HTML_FILE}\` (n = 1 to ${count})` : `one self-contained HTML file named \`${HTML_FILE}\``;
  const solutionsRule = solutions
    ? `- Put the solutions in their own section after all the questions, each one in a collapsed \`<details>\` block with a \`<summary>\` like "Solution to question 3", so I can try the question before I look. Add a small script that opens every \`<details>\` on \`beforeprint\`, so printed copies include the solutions.\n`
    : "";
  return `How to deliver it:

- Write the Practice Exam as ${each}, in the current folder, so I can open it in my browser with a double click. Inline all CSS; use no other local files. Set \`<html lang>\` to the Practice Exam's language and give it a \`<title>\` with the Subject's name.
- Write formulas in LaTeX between \`\\(…\\)\` (inline) and \`\\[…\\]\` (display), and render them with KaTeX: in \`<head>\`, \`<link rel="stylesheet" href="${KATEX}/katex.min.css">\`, \`<script defer src="${KATEX}/katex.min.js"></script>\` and \`<script defer src="${KATEX}/contrib/auto-render.min.js" onload="renderMathInElement(document.body)"></script>\`. Draw diagrams and circuits as inline SVG. Don't hotlink images from UPCommons.
- Keep the page plain and readable: a header with the Subject, its code, the length and the date; numbered questions with their marks when the source Exams give marks; and a print stylesheet (\`@media print\`) that keeps each question on one page and starts ${solutions ? "the solutions and " : ""}the source list on a new page, so Print → Save as PDF gives a clean copy.
${solutionsRule}- Make every citation a link: \`<a href="<upcommons_link>">\`.
- When you're done, tell me ${count > 1 ? "every file's full path" : "the file's full path"} and that ${count > 1 ? "they open" : "it opens"} in any browser. If you can't write files here (for example in a chat app), give me the whole HTML in one code block${count > 1 ? " per Practice Exam" : ""} and tell me to save it as \`${HTML_FILE}\` and open it.`;
}

/** LaTeX compiled to PDF when the student asks for it and a TeX engine is installed; HTML otherwise. */
function pdfDelivery(solutions: boolean, count: number): string {
  return `How to deliver it:

- I asked for a PDF typeset with LaTeX. Write \`${fileStem(count)}.tex\`${count > 1 ? ` (one per Practice Exam, n = 1 to ${count})` : ""} in the current folder (\`article\` class with \`amsmath\`, \`amssymb\`, \`hyperref\`, and \`tikz\` or \`circuitikz\` for diagrams), with ${solutions ? "the solutions starting on a new page after all the questions, then " : ""}the source list on a new page, and every citation a \`\\href\` to its upcommons_link.
- Check for a TeX engine first (\`tectonic\`, \`latexmk\` or \`pdflatex\`, e.g. with \`command -v\`) and compile with the first one you find. Keep each \`.tex\` file next to its PDF, and tell me ${count > 1 ? "every PDF's" : "the PDF's"} full path.
- If no TeX engine is installed, the compile fails and you can't fix it, or you can't run commands here, don't leave me with nothing: deliver it as HTML instead, as below, and tell me why there's no PDF (and, if a TeX engine was missing, that installing \`tectonic\` would make PDFs work next time).

${htmlDelivery(solutions, count).replace("How to deliver it:\n\n", "")}`;
}

/** Markdown, only when the student asks for it. */
function markdownDelivery(count: number): string {
  return `How to deliver it:

- Write ${count > 1 ? `one Markdown file per Practice Exam, named \`${fileStem(count)}.md\` (n = 1 to ${count}),` : `the Practice Exam as one Markdown file named \`${fileStem(count)}.md\``} in the current folder, with formulas in LaTeX between \`$…$\` and \`$$…$$\`, and every citation a Markdown link to its upcommons_link. Tell me ${count > 1 ? "every file's" : "the file's"} full path. If you can't write files here, give ${count > 1 ? "them" : "it"} to me in your reply.`;
}

function deliveryText(format: PracticeExamFormat, solutions: boolean, count: number): string {
  if (format === "pdf") return pdfDelivery(solutions, count);
  if (format === "markdown") return markdownDelivery(count);
  return htmlDelivery(solutions, count);
}

const has = (s: string | undefined): s is string => s !== undefined && s.trim() !== "";

export function practiceExamText({ subject, topics, length, solutions, format, count }: PracticeExamChoices): string {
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

  const several = count > 1;
  const countLine = several
    ? `How many: ${count} distinct Practice Exams. ` +
      "Each one stands on its own, with the length, topics and solutions rules above. " +
      "Don't reuse a question across them, and spread the source Exams so that each Practice Exam draws on different ones where the Subject has enough. " +
      "Keep their difficulty and topic coverage comparable, so any of them is fair practice. " +
      "If the source Exams can't support that many without repeating, build as many as they can support and tell me why."
    : "How many: one Practice Exam.";

  return `Build ${several ? `${count} Practice Exams` : "a Practice Exam"} for me from real UPC past Exams, using the Colzes tools.

Subject: ${subject.trim()}
${countLine}
${topicsLine}
${lengthLine}
${solutionsLine}

How to gather source Exams:

1. Resolve the Subject with find_subjects (it matches a name, an acronym or the official code). If several Subjects match (the same course under different codes in different Degree Plans, or similar names in different Schools), show me the candidates and ask which one I mean, and whether to include older plans' codes too. Don't guess.
2. List its Exams with list_exams, using the Subject's code. Prefer recent years. Kinds are Final, Partial (often numbered), Resit and Quiz (including what Subjects call a "Control"). About half of all Exams (54%; 77% at ETSEIB) have no kind in their title (it names only the term), so Colzes reads their kind from the downloaded text when it can; kind_source says whether a kind came from the title, the text, or neither ("none", kind "unknown"). To classify more of a Subject's Exams, download it with sync_subject. Check kind_counts: when many are still unknown, list without the kind filter and judge each Exam from its original title, year and content instead of trusting the filter.
3. Find Exams that cover the topics with search_exams. It searches titles plus only the cached text of Exams already downloaded on this machine, so a miss doesn't mean no Exam covers the topic: read promising Exams with get_exam first, or download the whole Subject with sync_subject (it takes a while: about 2 requests per second), then search again. Search in Catalan, Spanish and English (most UPC Exams are in Catalan or Spanish), with several wordings per topic, e.g. "cinemàtica", "cinemática", "kinematics".
4. Read the chosen Exams with get_exam. Read the PDF resource it links when formulas, diagrams or circuits matter, since extracted text can garble them. Restricted Exams need a UPCommons session: if get_exam says one is missing or expired, tell me to run \`colzes login\` in a terminal and then carry on. Open-access Exams never need it. You can check whether I'm logged in with status.

How to compose it:

- Compose the Practice Exam yourself from what you read. Colzes only finds and serves Exams; it doesn't write questions. Write new questions in the style, level and format of the source Exams (adapt, combine or vary them; don't just copy one Exam whole), and match the language I'm writing to you in unless I ask otherwise.
- Cite your sources. After each question, name the Exam(s) it was based on: their title, year and upcommons_link (from get_exam). End with a list of every source Exam you used.
- If you couldn't read enough Exams (none cached, restricted without a session, too few on these topics), tell me what you found and what's missing instead of filling gaps with made-up material presented as coming from real Exams.

${deliveryText(format, solutions, count)}`;
}
