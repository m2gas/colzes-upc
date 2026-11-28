import { z } from "zod";
import { EXAM_KINDS } from "../seed/title-parser.js";
import { structured, type RegisterTool } from "./context.js";

/** UPCommons tags languages with ISO 639-2 codes; accept the obvious other spellings too. */
export const LANGUAGE_ALIASES: Record<string, string> = {
  ca: "cat", catala: "cat", "català": "cat", catalan: "cat",
  es: "spa", castella: "spa", "castellà": "spa", spanish: "spa", "español": "spa", espanol: "spa",
  en: "eng", angles: "eng", "anglès": "eng", english: "eng",
};

export const KindSchema = z.enum(EXAM_KINDS);

export const ExamSchema = z.object({
  id: z.string().describe("Exam id; pass it to the tools that read Exams."),
  title: z.string().describe("Original UPCommons title, verbatim. Check it yourself when kind is unknown."),
  year: z.number().int().nullable().describe("Year of the issue date; null if UPCommons has none."),
  kind: KindSchema.describe("Parsed from the title: final, partial, resit, quiz (includes 'Control'), or unknown."),
  sequence: z.number().int().nullable().describe("Partial or Quiz number when the title gives one (Partial 2)."),
  includes_solutions: z.boolean().describe("True when the title says the Exam includes solutions."),
  languages: z.array(z.string()).describe("ISO 639-2 codes: cat, spa, eng. Rarely more than one."),
  access: z.enum(["open", "restricted"]).describe("open: anyone can read it; restricted: needs a UPC login."),
  url: z.string().describe("The Exam's UPCommons page."),
  cached: z.boolean().describe("True when the Exam is already downloaded on this machine."),
});

export const registerListExams: RegisterTool = (server, { store }) => {
  server.registerTool(
    "list_exams",
    {
      title: "List a Subject's Exams",
      description:
        "List the past Exams of one Subject (get its code from find_subjects), newest first, optionally filtered " +
        "by year range, kind and language. Each Exam has its original title plus fields parsed from it: kind " +
        "(final, partial, resit, quiz), Partial/Quiz number and whether solutions are included. " +
        "Warning: about half of all Exams have kind 'unknown' because their title names no kind " +
        "(e.g. 'FÍSICA (Examen 1r quadrimestre)'), so a kind filter can miss real Finals or Partials. " +
        "kind_counts shows how many Exams of each kind match the other filters; when many are unknown, " +
        "list without the kind filter and judge from the titles and dates.",
      inputSchema: {
        subject_code: z.string().trim().min(1).describe('Official Subject code, e.g. "240016".'),
        year_from: z.number().int().optional().describe("Earliest year to include (inclusive)."),
        year_to: z.number().int().optional().describe("Latest year to include (inclusive)."),
        kind: KindSchema.optional().describe("Only Exams of this kind. See the warning about 'unknown'."),
        language: z.string().trim().min(1).optional().describe('Exam language: "cat", "spa" or "eng".'),
      },
      outputSchema: {
        subject: z.object({ code: z.string(), name: z.string() }).describe("The Subject listed."),
        exams: z.array(ExamSchema).describe("Matching Exams, newest first. Exams without a year come last."),
        kind_counts: z
          .object(Object.fromEntries(EXAM_KINDS.map((k) => [k, z.number().int()])) as Record<(typeof EXAM_KINDS)[number], z.ZodNumber>)
          .describe("Exams per kind matching every filter except kind."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ subject_code, year_from, year_to, kind, language }) => {
      const lang = language === undefined ? undefined : (LANGUAGE_ALIASES[language.toLowerCase()] ?? language.toLowerCase());
      const listing = store.listExams({ subjectCode: subject_code, yearFrom: year_from, yearTo: year_to, kind, language: lang });
      if (!listing) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `No Subject with code "${subject_code}". Use find_subjects to look up its code.` }],
        };
      }
      return structured({ ...listing });
    },
  );
};
