import { z } from "zod";
import { EXAM_KINDS } from "../seed/title-parser.js";
import { searchWords } from "../store/search-text.js";
import { structured, type RegisterTool } from "./context.js";
import { ExamSchema, KindSchema, resolveLanguage } from "./list-exams.js";

const HitSchema = ExamSchema.extend({
  subject: z
    .object({ code: z.string(), name: z.string() })
    .nullable()
    .describe("The Exam's Subject; null when UPCommons tags none."),
  snippet: z
    .string()
    .describe("Excerpt in the original wording, matched words in **bold**: from the text when it matched, else the title."),
  matched_in: z
    .array(z.enum(["title", "text"]))
    .describe("Where the query's words were found: the title, the downloaded text, or both."),
});

const errorResult = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

/** `search_exams`: full-text search over Exam titles and downloaded text, entirely local. */
export const registerSearchExams: RegisterTool = (server, { store }) => {
  server.registerTool(
    "search_exams",
    {
      title: "Search Exams by keyword",
      description:
        "Find Exams covering a topic by keywords, searching Exam titles and the text of Exams already downloaded. " +
        "Only Exams already downloaded on this machine (read with get_exam, downloaded with sync_subject, or marked cached) are searched by content; " +
        "every other Exam is matched by its title only. Every word must appear; accents and case are ignored, and a " +
        "trailing * matches a prefix (cinem*). This is plain keyword search with no translation or synonyms: Exams are " +
        "written in Catalan, Spanish and English, so search once per language (e.g. 'cinemàtica', 'cinemática', " +
        "'kinematics'). Accepts list_exams' filters, with the Subject optional. Results carry list_exams' fields plus a " +
        "snippet, best matches first; kind_counts and the warning about kind 'unknown' work as in list_exams.",
      inputSchema: {
        query: z.string().min(1).describe('Keywords, e.g. "cinemàtica" or "molla elàstica". Not a search syntax.'),
        subject_code: z.string().trim().min(1).optional().describe('Only this Subject\'s Exams, e.g. "240016".'),
        year_from: z.number().int().optional().describe("Earliest year to include (inclusive)."),
        year_to: z.number().int().optional().describe("Latest year to include (inclusive)."),
        kind: KindSchema.optional().describe("Only Exams of this kind. Many Exams have kind 'unknown'."),
        language: z.string().trim().min(1).optional().describe('Exam language: "cat", "spa" or "eng".'),
      },
      outputSchema: {
        exams: z.array(HitSchema).describe("Matching Exams, best match first, at most 50."),
        total_matches: z.number().int().describe("How many Exams match; more than listed means narrow the search."),
        kind_counts: z
          .object(Object.fromEntries(EXAM_KINDS.map((k) => [k, z.number().int()])) as Record<(typeof EXAM_KINDS)[number], z.ZodNumber>)
          .describe("Matching Exams per kind under every filter except kind."),
        note: z.string().optional().describe("Present when a filter value was unrecognized (e.g. an unsupported language)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, subject_code, year_from, year_to, kind, language }) => {
      const words = searchWords(query);
      if (words.length === 0) return errorResult("The query needs at least one word (letters or digits).");
      const { code: lang, note: langNote } = resolveLanguage(language);
      const results = store.searchExams({ words, subjectCode: subject_code, yearFrom: year_from, yearTo: year_to, kind, language: lang });
      if (!results) return errorResult(`No Subject with code "${subject_code}". Use find_subjects to look up its code.`);
      const note = langNote && results.exams.length === 0 ? langNote : undefined;
      return structured(note ? { ...results, note } : { ...results });
    },
  );
};
