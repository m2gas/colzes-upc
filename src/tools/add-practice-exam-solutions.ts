import { randomBytes } from "node:crypto";
import { renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { markdownToHtml, sanitizeHtmlFragment } from "../practice-exam-markdown.js";
import { renderPracticeExam, type PracticeExamPage } from "../practice-exam-page.js";
import { structured, type RegisterTool } from "./context.js";

const failure = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

/**
 * `add_practice_exam_solutions`: atomically adds or updates worked solutions on
 * a Practice Exam saved during this server session (identified by opaque `exam_handle`).
 */
export const registerAddPracticeExamSolutions: RegisterTool = (server, { practiceExams }) => {
  server.registerTool(
    "add_practice_exam_solutions",
    {
      title: "Add solutions to a saved Practice Exam",
      description:
        "Adds or updates worked solutions on a Practice Exam saved earlier in this session using its `exam_handle`. " +
        "Streams them live into the open Practice Exam page so the student can click each question's Solution panel " +
        "directly in the browser without returning to chat or reloading, and atomically rewrites the session-owned HTML " +
        "file on disk so reloads and offline opens have them permanently (preserving timer, current question, and Done checkboxes).",
      inputSchema: {
        exam_handle: z
          .string()
          .trim()
          .min(1)
          .describe("Opaque `exam_handle` returned by `save_practice_exam` in this server session."),
        solutions: z
          .array(
            z.object({
              question_number: z.number().int().min(1).describe("1-based question number to attach the solution to."),
              solution: z
                .string()
                .optional()
                .describe("Worked solution in concise Markdown (`$...$`/`$$...$$` math supported). Preferred over `solution_html`."),
              solution_html: z.string().optional().describe("Worked solution as an HTML fragment."),
            }),
          )
          .min(1),
        open: z
          .boolean()
          .optional()
          .describe("Re-open the file in the browser. Default false (the student just reloads their existing tab)."),
      },
      outputSchema: {
        path: z.string().describe("The updated Practice Exam file's full path."),
        url: z.string().describe("file:// link to it."),
        updated_questions: z.number().int().describe("Number of questions whose solutions were updated in this call."),
        total_questions: z.number().int().describe("Total number of questions in the Practice Exam."),
        opened: z.boolean().describe("Whether it was opened in the student's browser."),
        message: z.string().describe("Student-facing summary noting that reloading preserves timer and progress."),
        warnings: z.array(z.string()).optional().describe("Non-fatal sanitization warnings, if any."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ exam_handle, solutions, open }) => {
      const registry = practiceExams.registry;
      if (!registry) {
        return failure("On-demand solutions are not enabled in this server session.");
      }
      const record = registry.get(exam_handle);
      if (!record) {
        return failure(
          `Unknown or expired exam_handle "${exam_handle}". Only Practice Exams created by save_practice_exam in this server session can be updated.`,
        );
      }

      const totalQuestions = record.page.questions.length;
      const warnings: string[] = [];
      const nextQuestions = record.page.questions.map((q) => ({ ...q, sources: q.sources.map((s) => ({ ...s })) }));
      const updatedNumbers = new Set<number>();

      for (const entry of solutions) {
        const n = entry.question_number;
        if (n < 1 || n > totalQuestions) {
          return failure(`question_number ${n} is out of range (1..${totalQuestions}).`);
        }
        const rawHtml =
          entry.solution !== undefined && entry.solution.trim() !== ""
            ? markdownToHtml(entry.solution)
            : entry.solution_html !== undefined && entry.solution_html.trim() !== ""
              ? entry.solution_html
              : undefined;
        if (rawHtml === undefined || rawHtml.trim() === "") {
          return failure(`Solution for question ${n} must provide non-empty \`solution\` (Markdown) or \`solution_html\`.`);
        }
        const sanitized = sanitizeHtmlFragment(rawHtml);
        if (sanitized.forbidden) {
          return failure(
            `Solution for question ${n} contains <${sanitized.forbidden}>, which isn't allowed. Remove it and call again.`,
          );
        }
        for (const w of sanitized.warnings) warnings.push(`Question ${n} solution: ${w}`);

        const existing = nextQuestions[n - 1];
        if (!existing) {
          return failure(`question_number ${n} is out of range (1..${totalQuestions}).`);
        }
        nextQuestions[n - 1] = {
          ...existing,
          solution_html: sanitized.html,
        };
        updatedNumbers.add(n);
      }

      const allSolved = nextQuestions.every((q) => Boolean(q.solution_html));
      const updatedPage: PracticeExamPage = {
        ...record.page,
        questions: nextQuestions,
        solutionsOnDemand: false,
        liveSolutions: allSolved ? undefined : record.page.liveSolutions,
      };
      const html = renderPracticeExam(updatedPage);

      try {
        atomicRewrite(record.path, html);
      } catch (err) {
        return failure(`Could not update the Practice Exam file: ${err instanceof Error ? err.message : String(err)}.`);
      }

      registry.update(exam_handle, updatedPage);
      if (practiceExams.live) {
        const published = new Map<number, string>();
        for (const [idx, q] of nextQuestions.entries()) {
          if (q.solution_html) published.set(idx + 1, q.solution_html);
        }
        practiceExams.live.publishSolutions(exam_handle, published);
      }
      const opened = open === true ? await practiceExams.open(record.path) : false;

      return structured({
        path: record.path,
        url: record.url,
        updated_questions: updatedNumbers.size,
        total_questions: totalQuestions,
        opened,
        message:
          `Added solutions for ${updatedNumbers.size} of ${totalQuestions} questions. ` +
          "They appear live inside the open Practice Exam page automatically (or reload the tab if reopened — your timer, current question, and Done checkboxes are preserved).",
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    },
  );
};

/** Atomically replaces `targetPath` via a sibling temporary file + rename. */
function atomicRewrite(targetPath: string, content: string): void {
  const tmpPath = join(dirname(targetPath), `.${basename(targetPath)}.${randomBytes(6).toString("hex")}.tmp`);
  try {
    writeFileSync(tmpPath, content, { flag: "wx", mode: 0o600 });
    renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw err;
  }
}
