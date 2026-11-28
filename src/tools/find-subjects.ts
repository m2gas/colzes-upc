import { z } from "zod";
import { FUZZY_WHEN_FEWER_THAN, SUBJECT_MATCHES } from "../store/subject-match.js";
import { structured, type RegisterTool } from "./context.js";

const SubjectSchema = z.object({
  code: z.string().describe("Official UPC Subject code, e.g. 240016. Use it with the other tools."),
  name: z.string().describe("Subject name as published in UPCommons."),
  degree_plans: z.array(z.string()).describe("Degree Plans this Subject's Exams are tagged with."),
  schools: z.array(z.string()).describe("Schools this Subject's Exams are tagged with."),
  exam_count: z.number().int().describe("Number of Exams available for this Subject."),
  match: z
    .enum(SUBJECT_MATCHES)
    .describe(
      "How this Subject matched, most confident first: code (exact official code), name (exact name), " +
        "acronym, prefix (name starts with the query), words (every query word starts a name word, in order), " +
        "fragment (part of the name), fuzzy (a guess allowing typos).",
    ),
});

export const registerFindSubjects: RegisterTool = (server, { store }) => {
  server.registerTool(
    "find_subjects",
    {
      title: "Find Subjects",
      description:
        "Find UPC Subjects (assignatures) that have past Exams in UPCommons, by name, acronym or official code. " +
        'Name matching ignores case and accents and treats Roman and Arabic numerals as equal ("fisica 1" finds ' +
        '"FÍSICA I", and never "FÍSICA II"). Acronyms are derived from the initials of the name ("EDA" finds ' +
        '"ESTRUCTURES DE DADES I ALGORISMES"). Results are ranked, best first, and each says how it matched in ' +
        "`match`: code, name, acronym, prefix, words, fragment, then fuzzy. Fuzzy matches tolerate typos " +
        `("fisca" finds "FÍSICA") and appear only when the other kinds found fewer than ${FUZZY_WHEN_FEWER_THAN} ` +
        "Subjects: treat them " +
        "as guesses and confirm with the student. " +
        "Narrow results with school and degree_plan (use list_degree_plans to get exact Degree Plan names). " +
        "The same course under a new code in a later plan is a different Subject, so a name search can return " +
        "several Subjects with similar names: use their Degree Plans to tell them apart, or ask the student.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .describe('Subject name (or part of it), e.g. "física", an acronym, e.g. "EDA", or an official code, e.g. "240016".'),
        school: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Only Subjects with Exams tagged with this School: its acronym, e.g. "ETSEIB", or part of its name.'),
        degree_plan: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe(
            'Only Subjects with Exams tagged with this Degree Plan: its exact name from list_degree_plans, ' +
              'e.g. "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)", or part of it.',
          ),
      },
      outputSchema: {
        subjects: z
          .array(SubjectSchema)
          .describe("Matching Subjects, best match first (see each one's match). Empty if none match."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query, school, degree_plan }) =>
      structured({ subjects: store.findSubjects({ query, school, degreePlan: degree_plan }) }),
  );
};
