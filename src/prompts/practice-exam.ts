import { z } from "zod";
import type { RegisterPrompt } from "./index.js";
import { practiceExamText } from "./practice-exam-text.js";

/** "yes"/"no" in the student's words. Prompt arguments are free text, so be lenient. */
const NO = new Set(["no", "n", "false", "0", "sense", "sin", "without", "none"]);
const wantsSolutions = (answer: string | undefined) =>
  answer === undefined || answer.trim() === "" || !NO.has(answer.trim().toLowerCase());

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
      },
    },
    ({ subject, topics, length, solutions }) => ({
      messages: [
        {
          role: "user",
          content: { type: "text", text: practiceExamText({ subject, topics, length, solutions: wantsSolutions(solutions) }) },
        },
      ],
    }),
  );
};
