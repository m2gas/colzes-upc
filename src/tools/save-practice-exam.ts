import { mkdirSync, writeFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { forbiddenElement, PAGE_LANGUAGES, renderPracticeExam, type ExamCitation } from "../practice-exam-page.js";
import { structured, type RegisterTool } from "./context.js";

const failure = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

/** `save_practice_exam`: lays out what the agent composed, saves it and opens it (ADR 0003). */
export const registerSavePracticeExam: RegisterTool = (server, { store, practiceExams }) => {
  server.registerTool(
    "save_practice_exam",
    {
      title: "Save and open a Practice Exam",
      description:
        "Saves a Practice Exam you composed as an HTML file and opens it in the student's browser. You write only the " +
        "questions and solutions; Colzes adds the layout, formula rendering, numbering, citations, source list and print " +
        "styles. Call it once per Practice Exam. Never overwrites a file.",
      inputSchema: {
        title: z.string().trim().min(1).describe('Page title, e.g. "Física I: Practice Exam".'),
        subject_code: z.string().trim().min(1).describe("The Subject's official code, e.g. 240016."),
        language: z.enum(PAGE_LANGUAGES).describe("Language the Practice Exam is written in: sets the page's labels."),
        info: z.string().optional().describe('Short line under the title, e.g. "2 hours, no notes".'),
        questions: z
          .array(
            z.object({
              html: z
                .string()
                .min(1)
                .describe(
                  "The question as an HTML fragment, without its number. Formulas in LaTeX between \\(…\\) and \\[…\\] " +
                    "(write \\lt for <). Diagrams as inline <svg>. No <script>, <style>, forms or external images.",
                ),
              marks: z.string().optional().describe('Marks, e.g. "2.5 points".'),
              solution_html: z.string().optional().describe("Worked solution, same rules; shown collapsed after all the questions."),
              source_exam_ids: z.array(z.string()).min(1).describe("Ids of the Exams this question is based on."),
            }),
          )
          .min(1),
        directory: z
          .string()
          .optional()
          .describe("Absolute path of the folder to save in: the student's current folder. Default: a Colzes folder in their home."),
        open: z.boolean().optional().describe("Open it in the browser. Default true."),
      },
      outputSchema: {
        path: z.string().describe("The file's full path: tell the student."),
        url: z.string().describe("file:// link to it."),
        opened: z.boolean().describe("Whether it was opened in the student's browser."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ title, subject_code, language, info, questions, directory, open }) => {
      if (directory !== undefined && !isAbsolute(directory)) return failure(`"${directory}" is not an absolute path.`);

      const citations = new Map<string, ExamCitation>();
      for (const id of new Set(questions.flatMap((q) => q.source_exam_ids))) {
        const exam = store.getExamCitation(id);
        if (!exam) return failure(`No Exam with id "${id}" in the index. Cite only Exams you read with get_exam.`);
        citations.set(id, exam);
      }
      for (const [i, q] of questions.entries()) {
        const element = forbiddenElement(q.html) ?? forbiddenElement(q.solution_html ?? "");
        if (element) return failure(`Question ${i + 1} contains <${element}>, which isn't allowed. Remove it and call again.`);
      }

      const date = localDate(new Date());
      const html = renderPracticeExam({
        title,
        subjectCode: subject_code,
        info,
        language,
        date,
        questions: questions.map((q) => ({ ...q, sources: [...new Set(q.source_exam_ids)].map((id) => citations.get(id)!) })),
      });
      let path: string;
      try {
        path = writeNew(directory ?? practiceExams.defaultDir, `practice-exam-${subject_code.replace(/[^\w-]+/g, "_")}-${date}`, html);
      } catch (err) {
        return failure(`Could not save the Practice Exam: ${err instanceof Error ? err.message : String(err)}. Try another directory.`);
      }
      const opened = open === false ? false : await practiceExams.open(path);
      return structured({ path, url: pathToFileURL(path).href, opened });
    },
  );
};

function localDate(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Writes `<stem>.html`, or `<stem>-2.html`, `-3`… when that name is taken. */
function writeNew(dir: string, stem: string, html: string): string {
  mkdirSync(dir, { recursive: true });
  for (let n = 1; ; n++) {
    const path = join(dir, `${stem}${n > 1 ? `-${n}` : ""}.html`);
    try {
      // "wx": fail rather than overwrite (or follow a link). The student's only, like everything Colzes writes.
      writeFileSync(path, html, { flag: "wx", mode: 0o600 });
      return path;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}
