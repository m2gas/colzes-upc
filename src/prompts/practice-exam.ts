import { z } from "zod";
import type { RegisterPrompt } from "./index.js";
import { practiceExamText, type PracticeExamFormat } from "./practice-exam-text.js";

/** "yes"/"no" in the student's words. Prompt arguments are free text, so be lenient. */
const NO = new Set(["no", "n", "false", "0", "sense", "sin", "without", "none"]);
const wantsSolutions = (answer: string | undefined) =>
  answer === undefined || answer.trim() === "" || !NO.has(answer.trim().toLowerCase());

/** The file format in the student's words; anything unrecognised gets the default, HTML. */
const FORMAT_WORDS: Record<string, PracticeExamFormat> = {
  html: "html", htm: "html", web: "html", browser: "html", navegador: "html",
  pdf: "pdf", latex: "pdf", tex: "pdf",
  md: "markdown", markdown: "markdown",
};
const formatOf = (answer: string | undefined): PracticeExamFormat =>
  FORMAT_WORDS[(answer ?? "").trim().toLowerCase()] ?? "html";

/** The "practice_exam" prompt (ADR 0002): guides the agent to compose a Practice Exam from Colzes' Exams. */
export const registerPracticeExam: RegisterPrompt = (server) => {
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
        solutions: z.string().optional().describe('Include worked solutions: "yes" (default) or "no".'),
        format: z
          .string()
          .optional()
          .describe(
            'File to deliver: "html" (default: one page that opens in the browser), "pdf" (typeset with LaTeX ' +
              'when a TeX engine is installed, else HTML) or "markdown".',
          ),
      },
    },
    ({ subject, topics, length, solutions, format }) => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: practiceExamText({ subject, topics, length, solutions: wantsSolutions(solutions), format: formatOf(format) }),
          },
        },
      ],
    }),
  );
};
