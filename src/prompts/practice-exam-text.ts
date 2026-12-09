import type { SessionStatus } from "../session/session.js";
import type { StudentDefault } from "../store/store.js";
import { applicable, missingNote } from "../student-default.js";

/**
 * The text of the "practice_exam" prompt: what the student's agent reads when
 * the student picks it. Edit the wording here; registration lives in
 * `practice-exam.ts`. Use the Glossary's terms (Exam, Practice Exam, Final,
 * Partial, Resit, Quiz, Subject) and the tools' real names: a test checks them.
 */

/** How the agent hands the Practice Exam to the student. */
export const PRACTICE_EXAM_FORMATS = ["html", "pdf", "markdown"] as const;
export type PracticeExamFormat = (typeof PRACTICE_EXAM_FORMATS)[number];

/** Whether worked solutions are added on demand, included inline, or omitted. */
export const PRACTICE_EXAM_SOLUTIONS = ["on-demand", "yes", "no"] as const;
export type PracticeExamSolutions = (typeof PRACTICE_EXAM_SOLUTIONS)[number];

export interface PracticeExamChoices {
  /** Subject as the student wrote it: name, acronym or official code. */
  subject: string;
  topics?: string;
  length?: string;
  /** `"on-demand"` (default), `"yes"`, `"no"`, or legacy boolean (`true` → `"yes"`, `false` → `"no"`). */
  solutions: PracticeExamSolutions | boolean;
  format: PracticeExamFormat;
  /** How many distinct Practice Exams to build (1 to MAX_PRACTICE_EXAMS). */
  count: number;
  /** The student's stored School and Degree Plan, if any. */
  studentDefault: StudentDefault;
  /** Current UPCommons session state from `session.status()`, if available. */
  session?: SessionStatus;
}

/** Alias for `PracticeExamChoices`. */
export type PracticeExamInput = PracticeExamChoices;

/** More than this and the source Exams run out of material to vary, and the agent's context fills up. */
export const MAX_PRACTICE_EXAMS = 5;

/** File name without extension; numbered when the student asked for several Practice Exams. */
const fileStem = (count: number) => `practice-exam-<subject code>-<YYYY-MM-DD>${count > 1 ? "-<n>" : ""}`;

function normalizeSolutions(solutions: PracticeExamSolutions | boolean): PracticeExamSolutions {
  if (solutions === true) return "yes";
  if (solutions === false) return "no";
  return solutions;
}

/** Colzes lays the page out, saves it and opens it (the default): the agent writes only the content. */
function htmlDelivery(solutions: PracticeExamSolutions, count: number): string {
  const solutionBullet =
    solutions === "on-demand"
      ? "- Leave `solution` out so the Practice Exam opens right away (each question shows a collapsed Solution panel in the browser). Right after save_practice_exam returns, immediately call add_practice_exam_solutions(exam_handle, ...) in the same turn with telegraphic worked solutions in Markdown (key equations, substitutions and final answers, verified once) — Colzes streams them live into the open page (no reload or return to chat needed) and saves them into the file on disk."
      : solutions === "yes"
        ? "- Put each question's telegraphic worked solution in its Markdown `solution` field (key equations, substitutions and final answers, verified once): Colzes shows it collapsed so I can try the question before I look."
        : "- Leave `solution` out and set `solutions_on_demand: false`.";

  const doneHint =
    solutions === "on-demand"
      ? `tell me ${count > 1 ? "every file's full path" : "the file's full path"} briefly and let me know solutions are ready inside each question's collapsed Solution panel.`
      : `tell me ${count > 1 ? "every file's full path" : "the file's full path"}, briefly.`;

  return `How to deliver it:

- Call save_practice_exam ${count > 1 ? `${count} times, once per Practice Exam` : "once, with the whole Practice Exam"}. It builds the HTML page (formulas, numbering, citations, source list, print styles), saves it without overwriting anything, and opens it in my browser. Omit \`directory\` unless you already know my preferred folder — Colzes saves to its default Practice Exams folder automatically. Don't write the HTML file yourself, and don't read it back afterwards.
- Write each question in concise Markdown in its \`body\` field, with LaTeX math in \`$…$\` (inline) and \`$$…$$\` (display). Draw a minimal inline \`<svg>\` (≤15 primitives) only where the question genuinely needs a diagram or circuit. Give marks when the source Exams give them.
${solutionBullet}
- Pass the source Exam IDs once in top-level \`source_exam_ids\` and cite them on each question with 1-based \`source_indices\`: Colzes turns them into links with title, year and upcommons_link, so don't write inline citations or a source list into the questions.
- When you're done, ${doneHint} If opened is false, open ${count > 1 ? "each file" : "the file"} for me with a command if you can run one (\`xdg-open\`, \`open\` or \`start\`); otherwise give me the link.`;
}

/** LaTeX compiled to PDF when the student asks for it and a TeX engine is installed; HTML otherwise. */
function pdfDelivery(solutions: PracticeExamSolutions, count: number): string {
  return `How to deliver it:

- I asked for a PDF typeset with LaTeX. Write \`${fileStem(count)}.tex\`${count > 1 ? ` (one per Practice Exam, n = 1 to ${count})` : ""} in the current folder (\`article\` class with \`amsmath\`, \`amssymb\`, \`hyperref\`, and \`tikz\` or \`circuitikz\` for diagrams), with ${solutions === "yes" ? "the solutions starting on a new page after all the questions, then " : ""}the source list on a new page, and every citation a \`\\href\` to its upcommons_link.
- Check for a TeX engine first (\`tectonic\`, \`latexmk\` or \`pdflatex\`, e.g. with \`command -v\`) and compile with the first one you find. Keep each \`.tex\` file next to its PDF, and tell me ${count > 1 ? "every PDF's" : "the PDF's"} full path.
- If no TeX engine is installed, the compile fails and you can't fix it, or you can't run commands here, don't leave me with nothing: deliver it as HTML instead, as below, and tell me why there's no PDF (and, if a TeX engine was missing, that installing \`tectonic\` would make PDFs work next time).

${htmlDelivery(solutions, count).replace("How to deliver it:\n\n", "")}`;
}

/** Markdown, only when the student asks for it. */
function markdownDelivery(count: number): string {
  return `How to deliver it:

- Write ${count > 1 ? `one Markdown file per Practice Exam, named \`${fileStem(count)}.md\` (n = 1 to ${count}),` : `the Practice Exam as one Markdown file named \`${fileStem(count)}.md\``} in the current folder, with formulas in LaTeX between \`$…$\` and \`$$…$$\`, and every citation a Markdown link to its upcommons_link. Tell me ${count > 1 ? "every file's" : "the file's"} full path. If you can't write files here, give ${count > 1 ? "them" : "it"} to me in your reply.`;
}

function deliveryText(format: PracticeExamFormat, solutions: PracticeExamSolutions, count: number): string {
  if (format === "pdf") return pdfDelivery(solutions, count);
  if (format === "markdown") return markdownDelivery(count);
  return htmlDelivery(solutions, count);
}

const has = (s: string | undefined): s is string => s !== undefined && s.trim() !== "";

/** Which Subject is meant, without asking what the student's default already settles. */
function resolveText(stored: StudentDefault): string {
  const { school, degreePlan } = applicable(stored);
  if (school !== undefined || degreePlan !== undefined) {
    const mine = [school && `School ${school}`, degreePlan && `Degree Plan ${degreePlan}`].filter(Boolean).join(", ");
    return (
      (stored.missing.length ? `${missingNote(stored)} ` : "") +
      `My default is ${mine}, and prepare_practice_exam applies it automatically: don't ask about my School, degree or older plans' codes. ` +
      'If it returns "needs_disambiguation", show me the candidates and ask which one I mean. Don\'t guess.'
    );
  }
  const choose =
    'If prepare_practice_exam returns "needs_disambiguation" (several Subjects match across Degree Plans or Schools), show me the candidates and ask which one I mean, and whether to include older plans\' codes too. Don\'t guess.';
  if (stored.state === "cleared") return choose;
  return (
    (stored.missing.length ? `${missingNote(stored)} ` : "") +
    `${choose} Colzes doesn't know my School and Degree Plan yet: if the candidates span several of either, ask which are mine in that same question. Then call set_default once (subject_code, plus what I told you) together with retrying prepare_practice_exam; if I'd rather not say, call it with clear: true.`
  );
}

function solutionsLine(mode: PracticeExamSolutions, format: PracticeExamFormat): string {
  if (mode === "no") {
    return "Solutions: do not include solutions. I will ask for them later if I want them.";
  }
  if (mode === "on-demand") {
    if (format === "html") {
      return (
        "Solutions: on demand — open the Practice Exam with questions first (omit solutions in save_practice_exam) " +
        "so I can start right away, then immediately follow up in the same turn with add_practice_exam_solutions " +
        "using the returned exam_handle and telegraphic worked solutions (key equations, substitutions and final " +
        "answers, verified once) so I can click each question's Solution panel directly in the HTML page."
      );
    }
    if (format === "pdf") {
      return (
        "Solutions: on demand — omit solutions from the file so I can start right away; I will ask for them later " +
        "if I want them (if falling back to HTML, add them later with add_practice_exam_solutions using the returned exam_handle)."
      );
    }
    return "Solutions: on demand — omit solutions from the file so I can start right away; I will ask for them later if I want them.";
  }
  if (format === "html") {
    return (
      "Solutions: include a telegraphic worked solution for every question (key equations, substitutions and final answers, verified once). " +
      "When a source Exam includes solutions (includes_solutions), check yours against it."
    );
  }
  return (
    "Solutions: include a telegraphic worked solution for every question, in a separate section after all the questions, " +
    "so I can attempt the Practice Exam first (verify numbers once; when a source Exam includes solutions, check yours against it)."
  );
}

function sessionLine(session: SessionStatus | undefined): string | null {
  if (!session) return null;
  if (session.logged_in) return "UPCommons session: active.";
  return (
    "UPCommons session: not logged in (restricted Exams that aren't cached yet need a session; open-access and cached Exams do not). " +
    'If prepare_practice_exam returns "needs_login", call the `login` tool directly to open the browser sign-in, ' +
    "or ask me to run `npx @m2gas/colzes login` in a terminal if a browser isn't available."
  );
}

export function practiceExamText({
  subject,
  topics,
  length,
  solutions,
  format,
  count,
  studentDefault,
  session,
}: PracticeExamChoices): string {
  const mode = normalizeSolutions(solutions);
  const hasTopics = has(topics);
  const topicsLine = hasTopics
    ? `Topics to cover: ${topics.trim()}.`
    : "Topics to cover: every topic of the Subject, weighted roughly as its past Exams weight them.";
  const lengthLine = has(length)
    ? `Length: ${length.trim()}.`
    : "Length: about the length of a typical Final of this Subject; judge it from the source Exams.";

  const several = count > 1;
  const countLine = several
    ? `How many: ${count} distinct Practice Exams. ` +
      "Each one stands on its own, with the length, topics and solutions rules above. " +
      "Don't reuse a question across them, and spread the source Exams so that each Practice Exam draws on different ones where the Subject has enough. " +
      "Keep their difficulty and topic coverage comparable, so any of them is fair practice. " +
      "If the source Exams can't support that many without repeating, build as many as they can support and tell me why."
    : "How many: one Practice Exam.";

  const examBudget = several ? "6–8 recent Exams (`max_exams`: 6 to 8)" : "2–3 recent Exams (`max_exams`: 2 to 3, default 3)";
  const gatherSteps: string[] = [
    `1. Call prepare_practice_exam once with \`subject\` for ${examBudget}. It resolves the Subject, checks the session, selects recent Exams (Kinds: Final, Partial — often numbered, Resit, and Quiz, including what Subjects call a "Control"), downloads and cleans their text concurrently, and skips cover-only scans. Pass \`kind\` only if I asked for a specific kind${mode === "yes" ? ", and `prefer_solutions: true` if helpful" : ""}. ${resolveText(studentDefault)}`,
  ];
  if (hasTopics) {
    gatherSteps.push(
      '2. Pass `topics` to prepare_practice_exam as an array of wordings in Catalan, Spanish and English (most UPC Exams are in Catalan or Spanish), e.g. `["cinemàtica", "cinemática", "kinematics"]`. If prepare_practice_exam does not return enough Exams covering those topics, fall back to search_exams (which searches titles and cached text of downloaded Exams) with those wordings and read promising hits with get_exam.',
    );
  }
  const nextStep = gatherSteps.length + 1;
  gatherSteps.push(
    `${nextStep}. If prepare_practice_exam returns "needs_login", call the \`login\` tool directly to sign me in via browser (or ask me to run \`npx @m2gas/colzes login\` in a terminal if a browser isn't available), then retry prepare_practice_exam. Only read a linked PDF resource if a question you want to use is unreadable in the extracted text (garbled formulas, diagrams or circuits).`,
  );

  const composeBullets: string[] = [
    `- I'm waiting for it, so be quick: go straight from prepare_practice_exam to ${format === "html" ? "save_practice_exam" : "writing the file"} without announcing steps or drafting twice.${mode === "yes" ? " Verify numbers in your solutions once." : ""}`,
    "- Compose the Practice Exam yourself from what you read. Colzes only finds and serves Exams; it doesn't write questions. Write new questions in the style, level and format of the source Exams (adapt, combine or vary them; don't just copy one Exam whole), and match the language I'm writing to you in unless I ask otherwise.",
  ];
  if (format !== "html") {
    composeBullets.push(
      "- Cite your sources. After each question, name the Exam(s) it was based on: their title, year and upcommons_link. End with a list of every source Exam you used.",
    );
  }
  composeBullets.push(
    "- If you couldn't read enough Exams (none cached, restricted without a session, too few on these topics), tell me what you found and what's missing instead of filling gaps with made-up material presented as coming from real Exams.",
  );

  const headerLines = [
    `Subject: ${subject.trim()}`,
    countLine,
    topicsLine,
    lengthLine,
    solutionsLine(mode, format),
    sessionLine(session),
  ].filter((line): line is string => line !== null);

  return `Build ${several ? `${count} Practice Exams` : "a Practice Exam"} for me from real UPC past Exams, using the Colzes tools.

${headerLines.join("\n")}

How to gather source Exams:

${gatherSteps.join("\n")}

How to compose it:

${composeBullets.join("\n")}

${deliveryText(format, mode, count)}`;
}
