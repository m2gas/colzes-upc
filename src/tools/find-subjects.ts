import { z } from "zod";
import type { LiveLookupOutcome } from "../live-lookup.js";
import type { SubjectSummary } from "../store/store.js";
import { FUZZY_WHEN_FEWER_THAN, SUBJECT_MATCHES } from "../store/subject-match.js";
import { structured, type RegisterTool } from "./context.js";

/** Local matches plus `live`: just fetched from UPCommons because the index had nothing sure. */
const MATCHES = [...SUBJECT_MATCHES, "live"] as const;
type FoundSubject = Omit<SubjectSummary, "match"> & { match: (typeof MATCHES)[number] };

const SubjectSchema = z.object({
  code: z.string().describe("Official UPC Subject code, e.g. 240016. Use it with the other tools."),
  name: z.string().describe("Subject name as published in UPCommons."),
  degree_plans: z.array(z.string()).describe("Degree Plans this Subject's Exams are tagged with."),
  schools: z.array(z.string()).describe("Schools this Subject's Exams are tagged with."),
  exam_count: z.number().int().describe("Number of Exams available for this Subject."),
  match: z
    .enum(MATCHES)
    .describe(
      "How this Subject matched, most confident first: code (exact official code), name (exact name), " +
        "acronym, prefix (name starts with the query), words (every query word starts a name word, in order), " +
        "fragment (part of the name), fuzzy (a guess allowing typos). live: not in the local index, just fetched " +
        "from UPCommons; its name or code matches the query, and it is in the index from now on.",
    ),
});

export const registerFindSubjects: RegisterTool = (server, { store, liveLookup }) => {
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
        "When the local index has no match, or only fuzzy ones, Colzes also asks UPCommons (metadata only, up to " +
        "15 seconds) for Subjects it doesn't have yet, e.g. from another School or published recently. Those " +
        'come back as match "live", are added to the index, and work with the other tools right away; `note` ' +
        "says what happened, including when UPCommons couldn't be reached. " +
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
        note: z
          .string()
          .optional()
          .describe("Present when Colzes asked UPCommons for Subjects missing from the index: what it found, or why it couldn't."),
      },
      // Reads UPCommons and adds metadata to the local index (a cache); never changes anything remote.
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, school, degree_plan }) => {
      const find = () => store.findSubjects({ query, school, degreePlan: degree_plan });
      const local = find();
      // A strong local match keeps the search offline.
      if (local.some((s) => s.match !== "fuzzy")) return structured({ subjects: local });

      const outcome = await liveLookup.lookup(query);
      if (outcome.state !== "added") {
        const note = noteFor(outcome, 0);
        return structured(note ? { subjects: local, note } : { subjects: local });
      }
      const added = new Set(outcome.codes);
      const subjects: FoundSubject[] = find().map((s) => (added.has(s.code) ? { ...s, match: "live" } : s));
      return structured({ subjects, note: noteFor(outcome, subjects.filter((s) => s.match === "live").length) });
    },
  );
};

function noteFor(outcome: LiveLookupOutcome, shown: number): string | undefined {
  switch (outcome.state) {
    case "added":
      return shown > 0
        ? `The local index had no sure match, so Colzes asked UPCommons and added ${shown} Subject(s) marked "live" ` +
            "(metadata only). They are in the index now."
        : "The local index had no sure match, so Colzes asked UPCommons and added matching Subjects, " +
            "but none passes the school / degree_plan filter.";
    case "none":
      return "The local index had no sure match, so Colzes also asked UPCommons: it has no other Subject matching this query.";
    case "failed":
      return (
        "The local index had no sure match, and Colzes could not reach UPCommons to look for Subjects missing from it " +
        `(${outcome.message}). These are local results only; try again in a minute.`
      );
    case "skipped":
      return undefined;
  }
}
