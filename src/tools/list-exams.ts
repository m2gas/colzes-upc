import { z } from "zod";
import { EXAM_KINDS } from "../seed/title-parser.js";
import { KIND_SOURCES } from "../store/store.js";
import { structured, type RegisterTool } from "./context.js";

/** UPCommons tags languages with ISO 639-2 codes; accept the obvious other spellings too. */
export const LANGUAGE_ALIASES: Record<string, string> = {
  ca: "cat", catala: "cat", "català": "cat", catalan: "cat",
  es: "spa", castella: "spa", "castellà": "spa", spanish: "spa", "español": "spa", espanol: "spa",
  en: "eng", angles: "eng", "anglès": "eng", english: "eng",
};

/** ISO 639-2 language codes used across UPCommons Exams. */
export const SUPPORTED_LANGUAGES = ["cat", "spa", "eng"] as const;
const SUPPORTED_LANGUAGE_SET = new Set<string>(SUPPORTED_LANGUAGES);

/** Default cap for `list_exams` to keep responses compact; pass `limit: 0` for all. */
export const DEFAULT_LIST_LIMIT = 30;

/**
 * Normalizes a user-supplied language filter to an ISO 639-2 code.
 * When the input isn't a recognized code or alias, returns a helpful `note` naming the supported codes.
 */
export function resolveLanguage(language: string | undefined): { code: string | undefined; note?: string } {
  if (language === undefined) return { code: undefined };
  const lower = language.toLowerCase();
  const alias = LANGUAGE_ALIASES[lower];
  if (alias) return { code: alias };
  if (SUPPORTED_LANGUAGE_SET.has(lower)) return { code: lower };
  return {
    code: lower,
    note: `Unrecognized language "${language}". Supported codes are cat (Catalan), spa (Spanish), and eng (English).`,
  };
}

export const KindSchema = z.enum(EXAM_KINDS);

/** An Exam's kind fields, as list_exams, search_exams and get_exam all report them. */
export const KindFields = {
  kind: KindSchema.describe(
    "final, partial, resit, quiz (includes 'Control'), or unknown. From the title; when the title names no kind, " +
      "from the header of the downloaded text (see kind_source).",
  ),
  sequence: z.number().int().nullable().describe("Partial or Quiz number when the title (or the text) gives one (Partial 2)."),
  includes_solutions: z.boolean().describe("True when the title (or the text's header) says the Exam includes solutions."),
  kind_source: z
    .enum(KIND_SOURCES)
    .describe(
      "Where kind came from: title; text (the title names none, the downloaded Exam's header does); " +
        "none (unknown: not downloaded yet or its header doesn't say either; judge it yourself from title, date and content).",
    ),
};

export const ExamSchema = z.object({
  id: z.string().describe("Exam id; pass it to the tools that read Exams."),
  title: z.string().describe("Original UPCommons title, verbatim. Check it yourself when kind is unknown."),
  year: z.number().int().nullable().describe("Year of the issue date; null if UPCommons has none."),
  kind: KindFields.kind,
  sequence: KindFields.sequence,
  includes_solutions: KindFields.includes_solutions,
  languages: z.array(z.string()).describe("ISO 639-2 codes: cat, spa, eng. Rarely more than one."),
  access: z.enum(["open", "restricted"]).describe("open: anyone can read it; restricted: needs a UPC login."),
  url: z.string().describe("The Exam's UPCommons page."),
  cached: z.boolean().describe("True when the Exam is already downloaded on this machine."),
  kind_source: KindFields.kind_source,
});

/** Number of newest uncached Exams to speculatively prefetch (TEXT-only) after `list_exams`. */
const LIST_EXAMS_PREFETCH_COUNT = 5;

export const registerListExams: RegisterTool = (server, { store, prefetch }) => {
  server.registerTool(
    "list_exams",
    {
      title: "List a Subject's Exams",
      description:
        "List the past Exams of one Subject (get its code from find_subjects), newest first, optionally filtered " +
        `by year range, kind and language (capped at ${DEFAULT_LIST_LIMIT} by default; pass limit: 0 for all). ` +
        "Each Exam has its original title plus its kind (final, partial, resit, " +
        "quiz), Partial/Quiz number and whether solutions are included, read from the title, or, when the title " +
        "names no kind, from the header of the Exam's downloaded text; kind_source says which (title, text or none). " +
        "Warning: about half of all Exams (54%; 77% at ETSEIB) have kind 'unknown' by title alone, because their title names only the " +
        "term (e.g. 'QUÍMICA II (2n quadrimestre)'), so a kind filter can miss real Finals or Partials. Downloading " +
        "a Subject with sync_subject (or reading Exams with get_exam) lets Colzes classify many of them from their " +
        "text. kind_counts shows how many Exams of each kind match the other filters; when many are still unknown, " +
        "list without the kind filter and judge from the titles, dates and content.",
      inputSchema: {
        subject_code: z.string().trim().min(1).describe('Official Subject code, e.g. "240016".'),
        year_from: z.number().int().optional().describe("Earliest year to include (inclusive)."),
        year_to: z.number().int().optional().describe("Latest year to include (inclusive)."),
        kind: KindSchema.optional().describe("Only Exams of this kind. See the warning about 'unknown'."),
        language: z.string().trim().min(1).optional().describe('Exam language: "cat", "spa" or "eng".'),
        limit: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(`Maximum Exams to return, newest first. Defaults to ${DEFAULT_LIST_LIMIT}; pass 0 for all.`),
      },
      outputSchema: {
        subject: z.object({ code: z.string(), name: z.string() }).describe("The Subject listed."),
        exams: z.array(ExamSchema).describe("Matching Exams, newest first (capped by limit). Exams without a year come last."),
        total_exams: z.number().int().describe("Total matching Exams under every filter, before limit."),
        cached_count: z.number().int().describe("How many of those matching Exams are already downloaded on this machine."),
        kind_counts: z
          .object(Object.fromEntries(EXAM_KINDS.map((k) => [k, z.number().int()])) as Record<(typeof EXAM_KINDS)[number], z.ZodNumber>)
          .describe("Exams per kind matching every filter except kind."),
        note: z.string().optional().describe("Present when a filter value was unrecognized (e.g. an unsupported language)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ subject_code, year_from, year_to, kind, language, limit }) => {
      const { code: lang, note: langNote } = resolveLanguage(language);
      const cap = limit ?? DEFAULT_LIST_LIMIT;
      const listing = store.listExams({
        subjectCode: subject_code,
        yearFrom: year_from,
        yearTo: year_to,
        kind,
        language: lang,
        limit: cap,
      });
      if (!listing) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `No Subject with code "${subject_code}". Use find_subjects to look up its code.` }],
        };
      }
      if (prefetch) {
        const uncached = listing.exams.filter((e) => !e.cached).slice(0, LIST_EXAMS_PREFETCH_COUNT).map((e) => e.id);
        if (uncached.length > 0) prefetch.texts(uncached);
      }
      const note = langNote && listing.exams.length === 0 ? langNote : undefined;
      return structured(note ? { ...listing, note } : { ...listing });
    },
  );
};
