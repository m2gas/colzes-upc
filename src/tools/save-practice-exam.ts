import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { markdownToHtml, sanitizeHtmlFragment } from "../practice-exam-markdown.js";
import type { LiveSolutionsConfig } from "../practice-exam-live.js";
import {
  renderPracticeExam,
  type ExamCitation,
  type PageLanguage,
  type PracticeExamPage,
  type PracticeQuestion,
} from "../practice-exam-page.js";
import { createPracticeExamHandle } from "../practice-exam-session.js";
import { structured, type RegisterTool } from "./context.js";

const failure = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

const LANGUAGE_ALIASES: Record<string, PageLanguage> = {
  ca: "ca",
  cat: "ca",
  catala: "ca",
  catalan: "ca",
  "ca-es": "ca",
  valencia: "ca",
  es: "es",
  spa: "es",
  esp: "es",
  castella: "es",
  castellano: "es",
  espanol: "es",
  spanish: "es",
  "es-es": "es",
  en: "en",
  eng: "en",
  english: "en",
  "en-gb": "en",
  "en-us": "en",
};

/** Normalizes ISO codes and common language names/aliases to `"ca" | "es" | "en"`. */
export function normalizePageLanguage(raw: string): PageLanguage | undefined {
  const key = raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "");
  return LANGUAGE_ALIASES[key];
}

/** Expands a leading `~` or `~/` (or `~\`) to the student's home directory. */
export function expandTilde(dir: string): string {
  if (dir === "~") return homedir();
  if (dir.startsWith("~/") || dir.startsWith("~\\")) return join(homedir(), dir.slice(2));
  return dir;
}

/** `save_practice_exam`: lays out what the agent composed, saves it and opens it (ADR 0003). */
export const registerSavePracticeExam: RegisterTool = (server, { store, practiceExams }) => {
  server.registerTool(
    "save_practice_exam",
    {
      title: "Save and open a Practice Exam",
      description:
        "Saves a Practice Exam you composed as an HTML file and opens it in the student's browser. Prefer concise " +
        "Markdown (`body`, optional `solution`) with `$...$`/`$$...$$` math and top-level `source_exam_ids` + 1-based " +
        "`source_indices`; raw HTML (`html`, `solution_html`) is also accepted. Colzes adds the layout, formula rendering, " +
        "numbering, citations, source list and print styles. Omit `solution` here so the page opens fast, then immediately " +
        "call `add_practice_exam_solutions` in the same turn with the returned `exam_handle` (unless the student asked for " +
        "no solutions) so answers stream live into the open page without returning to chat. Never overwrites a file.",
      inputSchema: {
        title: z.string().trim().min(1).describe('Page title, e.g. "Física I: Practice Exam".'),
        subject_code: z.string().trim().min(1).describe("The Subject's official code, e.g. 240016."),
        language: z
          .string()
          .trim()
          .min(1)
          .describe('Language the Practice Exam is written in ("ca", "es", "en", or aliases like "cat", "català", "spa", "english").'),
        info: z.string().optional().describe('Short line under the title, e.g. "2 hours, no notes".'),
        source_exam_ids: z
          .array(z.string())
          .optional()
          .describe("Top-level list of source Exam IDs, referenced from questions via 1-based `source_indices`."),
        questions: z
          .array(
            z.object({
              body: z
                .string()
                .min(1)
                .optional()
                .describe(
                  "The question in concise Markdown, without its number. Math with $…$ / $$…$$ (or \\(…\\) / \\[…\\]). " +
                    "Inline <svg> diagrams pass through. Preferred over `html`.",
                ),
              html: z
                .string()
                .min(1)
                .optional()
                .describe(
                  "Backwards-compatible HTML fragment for the question, without its number. At least one of `body` or `html` is required.",
                ),
              marks: z.string().optional().describe('Marks, e.g. "2.5 points".'),
              solution: z
                .string()
                .optional()
                .describe(
                  "Worked solution in Markdown; shown collapsed. Omit here so the page opens fast, then immediately send solutions via `add_practice_exam_solutions`.",
                ),
              solution_html: z.string().optional().describe("Worked solution as an HTML fragment; shown collapsed."),
              source_indices: z
                .array(z.number().int().min(1))
                .optional()
                .describe("1-based indices into top-level `source_exam_ids` for this question."),
              source_exam_ids: z
                .array(z.string())
                .optional()
                .describe("IDs of the Exams this question is based on (alternative or addition to `source_indices`)."),
            }),
          )
          .min(1),
        solutions_on_demand: z
          .boolean()
          .optional()
          .describe(
            "Enable live Solution panels when no solutions are included yet. Default true when no question has a solution; set false only if the student explicitly asked for no solutions.",
          ),
        directory: z
          .string()
          .optional()
          .describe("Absolute path (or `~/...`) of the folder to save in. Default: a Colzes folder in the student's home."),
        open: z.boolean().optional().describe("Open it in the browser. Default true."),
      },
      outputSchema: {
        path: z.string().describe("The file's full path: tell the student."),
        url: z.string().describe("file:// link to it."),
        opened: z.boolean().describe("Whether it was opened in the student's browser."),
        exam_handle: z
          .string()
          .optional()
          .describe("Opaque session handle to pass immediately to `add_practice_exam_solutions` in this same turn."),
        solutions_included: z.boolean().describe("Whether any question includes a worked solution."),
        next_step: z
          .string()
          .optional()
          .describe("Immediate follow-up action required when live Solution panels are waiting in the open browser page."),
        warnings: z.array(z.string()).optional().describe("Non-fatal sanitization warnings, if any."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async ({ title, subject_code, language, info, source_exam_ids: topSourceIds, questions, solutions_on_demand, directory, open }) => {
      const pageLanguage = normalizePageLanguage(language);
      if (!pageLanguage) {
        return failure(`Unsupported language "${language}". Use "ca", "es", or "en".`);
      }

      let targetDir = practiceExams.defaultDir;
      if (directory !== undefined) {
        const expanded = expandTilde(directory);
        if (!isAbsolute(expanded)) return failure(`"${directory}" is not an absolute path.`);
        targetDir = expanded;
      }

      const topIds = topSourceIds ?? [];
      const perQuestionRawIds: string[][] = [];
      for (const [i, q] of questions.entries()) {
        const ids: string[] = [];
        if (q.source_indices !== undefined) {
          if (topIds.length === 0) {
            return failure(`Question ${i + 1} uses source_indices, which requires top-level source_exam_ids.`);
          }
          for (const idx of q.source_indices) {
            const mapped = topIds[idx - 1];
            if (mapped === undefined) {
              return failure(`Question ${i + 1} has source_indices value ${idx} out of range (1..${topIds.length}).`);
            }
            ids.push(mapped);
          }
        }
        if (q.source_exam_ids !== undefined) {
          ids.push(...q.source_exam_ids);
        }
        if (ids.length === 0) {
          return failure(`Question ${i + 1} must cite at least one source Exam via source_indices or source_exam_ids.`);
        }
        perQuestionRawIds.push(ids);
      }

      const citations = new Map<string, { canonical: string; citation: ExamCitation }>();
      const resolveCitation = (rawId: string): { canonical: string; citation: ExamCitation } | undefined => {
        const trimmed = rawId.trim();
        if (!trimmed) return undefined;
        const cacheKey = trimmed.toLowerCase();
        const cached = citations.get(cacheKey);
        if (cached) return cached;
        const exact = store.getExamCitation(trimmed);
        if (exact) {
          const entry = { canonical: trimmed, citation: exact };
          citations.set(cacheKey, entry);
          return entry;
        }
        const lowered = trimmed.toLowerCase();
        if (lowered !== trimmed) {
          const ci = store.getExamCitation(lowered);
          if (ci) {
            const entry = { canonical: lowered, citation: ci };
            citations.set(cacheKey, entry);
            return entry;
          }
        }
        return undefined;
      };

      for (const rawId of [...topIds, ...perQuestionRawIds.flat()]) {
        if (!resolveCitation(rawId)) {
          return failure(`No Exam with id "${rawId}" in the index. Cite only Exams you read with prepare_practice_exam or get_exam.`);
        }
      }

      const warnings: string[] = [];
      const renderedQuestions: PracticeQuestion[] = [];

      for (const [i, q] of questions.entries()) {
        const rawQuestionHtml = q.body !== undefined ? markdownToHtml(q.body) : q.html;
        if (!rawQuestionHtml || rawQuestionHtml.trim() === "") {
          return failure(`Question ${i + 1} must provide non-empty \`body\` (Markdown) or \`html\`.`);
        }
        const qSanitized = sanitizeHtmlFragment(rawQuestionHtml);
        if (qSanitized.forbidden) {
          return failure(`Question ${i + 1} contains <${qSanitized.forbidden}>, which isn't allowed. Remove it and call again.`);
        }
        for (const w of qSanitized.warnings) warnings.push(`Question ${i + 1}: ${w}`);

        let solutionHtml: string | undefined;
        const rawSolutionHtml =
          q.solution !== undefined && q.solution.trim() !== ""
            ? markdownToHtml(q.solution)
            : q.solution_html !== undefined && q.solution_html.trim() !== ""
              ? q.solution_html
              : undefined;
        if (rawSolutionHtml !== undefined) {
          const sSanitized = sanitizeHtmlFragment(rawSolutionHtml);
          if (sSanitized.forbidden) {
            return failure(`Question ${i + 1} contains <${sSanitized.forbidden}>, which isn't allowed. Remove it and call again.`);
          }
          for (const w of sSanitized.warnings) warnings.push(`Question ${i + 1} solution: ${w}`);
          solutionHtml = sSanitized.html;
        }

        const seenSources = new Set<string>();
        const sources: ExamCitation[] = [];
        for (const rawId of perQuestionRawIds[i] ?? []) {
          const resolved = resolveCitation(rawId)!;
          if (!seenSources.has(resolved.canonical)) {
            seenSources.add(resolved.canonical);
            sources.push(resolved.citation);
          }
        }

        renderedQuestions.push({
          html: qSanitized.html,
          marks: q.marks,
          solution_html: solutionHtml,
          sources,
        });
      }

      const solutionsIncluded = renderedQuestions.some((q) => Boolean(q.solution_html));
      const solutionsOnDemand = solutionsIncluded ? false : (solutions_on_demand ?? true);
      const date = localDate(new Date());
      const preHandle = practiceExams.registry ? createPracticeExamHandle() : undefined;
      let liveSolutions: LiveSolutionsConfig | undefined;
      if (solutionsOnDemand && preHandle && practiceExams.live) {
        try {
          liveSolutions = await practiceExams.live.prepareExam(preHandle, renderedQuestions.length);
        } catch {
          // Graceful fallback: static on-demand page if loopback port cannot be bound.
        }
      }
      const page: PracticeExamPage = {
        title,
        subjectCode: subject_code,
        info,
        language: pageLanguage,
        date,
        questions: renderedQuestions,
        solutionsOnDemand,
        ...(liveSolutions ? { liveSolutions } : {}),
      };
      const html = renderPracticeExam(page);

      let path: string;
      try {
        path = writeNew(targetDir, `practice-exam-${subject_code.replace(/[^\w-]+/g, "_")}-${date}`, html);
      } catch (err) {
        return failure(`Could not save the Practice Exam: ${err instanceof Error ? err.message : String(err)}. Try another directory.`);
      }

      const url = pathToFileURL(path).href;
      const examHandle = practiceExams.registry?.register({ path, url, page }, preHandle);
      const opened = open === false ? false : await practiceExams.open(path);
      const nextStep =
        solutionsOnDemand && liveSolutions && examHandle !== undefined
          ? `REQUIRED NOW (same turn): The open Practice Exam page is showing live "Preparing solutions…" panels waiting for you. ` +
            `Call add_practice_exam_solutions(exam_handle: "${examHandle}", solutions: [...]) right now with concise telegraphic ` +
            `worked solutions for all ${renderedQuestions.length} questions before replying to the student.`
          : undefined;

      return structured({
        path,
        url,
        opened,
        ...(examHandle !== undefined ? { exam_handle: examHandle } : {}),
        solutions_included: solutionsIncluded,
        ...(nextStep !== undefined ? { next_step: nextStep } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
      });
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
