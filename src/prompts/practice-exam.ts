import { z } from "zod";
import type { RegisterPrompt } from "./index.js";
import {
  MAX_PRACTICE_EXAMS,
  practiceExamText,
  type PracticeExamFormat,
  type PracticeExamSolutions,
} from "./practice-exam-text.js";

/** "on-demand" (default) / "yes" / "no" in the student's words. Prompt arguments are free text, so be lenient. */
const NO = new Set(["no", "n", "false", "0", "sense", "sin", "without", "none"]);
const YES = new Set(["yes", "y", "true", "1", "si", "sí", "s", "amb", "con", "with", "inline", "now", "all"]);
const solutionsOf = (answer: string | undefined): PracticeExamSolutions => {
  const text = (answer ?? "").trim().toLowerCase();
  if (text === "") return "on-demand";
  if (NO.has(text)) return "no";
  if (YES.has(text)) return "yes";
  return "on-demand";
};

/** The file format in the student's words; anything unrecognised gets the default, HTML. */
const FORMAT_WORDS: Record<string, PracticeExamFormat> = {
  html: "html", htm: "html", web: "html", browser: "html", navegador: "html",
  pdf: "pdf", latex: "pdf", tex: "pdf",
  md: "markdown", markdown: "markdown",
};
const formatOf = (answer: string | undefined): PracticeExamFormat =>
  FORMAT_WORDS[(answer ?? "").trim().toLowerCase()] ?? "html";

/** How many Practice Exams, in digits or as a small number word; anything else means one. Capped at MAX_PRACTICE_EXAMS. */
const COUNT_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  un: 1, una: 1, dos: 2, dues: 2, tres: 3, quatre: 4, cuatro: 4, cinc: 5, cinco: 5,
};
const countOf = (answer: string | undefined): number => {
  const text = (answer ?? "").trim().toLowerCase();
  const n = Number(/-?\d+/.exec(text)?.[0] ?? COUNT_WORDS[text.split(/\s+/)[0] ?? ""] ?? 1);
  return Math.min(Math.max(Number.isFinite(n) ? Math.floor(n) : 1, 1), MAX_PRACTICE_EXAMS);
};

/** The "practice_exam" prompt (ADR 0002): guides the agent to compose a Practice Exam from Colzes' Exams. */
export const registerPracticeExam: RegisterPrompt = (server, { store, session }) => {
  server.registerPrompt(
    "practice_exam",
    {
      title: "Practice Exam",
      description:
        "Compose a Practice Exam for a UPC Subject from its real past Exams, citing the Exams each question came from.",
      argsSchema: {
        subject: z.string().describe('The Subject: name, acronym or official code, e.g. "Física I", "EDA" or "240016".'),
        topics: z.string().optional().describe("Topics to cover, e.g. \"kinematics, rigid body\". Default: the whole Subject."),
        length: z.string().optional().describe('How long, e.g. "4 problems" or "2 hours". Default: like a typical Final.'),
        count: z
          .string()
          .optional()
          .describe(`How many distinct Practice Exams to build, 1 to ${MAX_PRACTICE_EXAMS}, e.g. "3". Default: 1.`),
        solutions: z
          .string()
          .optional()
          .describe(
            'Worked solutions: "on-demand" (default: questions open first, then solutions stream live into the page), "yes" (inline), or "no".',
          ),
        format: z
          .string()
          .optional()
          .describe(
            'File to deliver: "html" (default: one page that opens in the browser), "pdf" (typeset with LaTeX ' +
              'when a TeX engine is installed, else HTML) or "markdown".',
          ),
      },
    },
    ({ subject, topics, length, count, solutions, format }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: practiceExamText({
              subject,
              topics,
              length,
              solutions: solutionsOf(solutions),
              format: formatOf(format),
              count: countOf(count),
              studentDefault: store.studentDefault(),
              session: session.status(),
            }),
          },
        },
      ],
    }),
  );
};
