import { z } from "zod";
import type { LiveLookup, LiveLookupOutcome } from "../live-lookup.js";
import type { Store, SubjectSummary } from "../store/store.js";
import { FUZZY_WHEN_FEWER_THAN, SUBJECT_MATCHES, type SubjectMatch } from "../store/subject-match.js";
import { applicable, missingNote, SET_DEFAULT_HINT } from "../student-default.js";
import { structured, type RegisterTool } from "./context.js";

/** Local matches plus `live`: just fetched from UPCommons because the index had nothing sure. */
const MATCHES = [...SUBJECT_MATCHES, "live"] as const;
export type FoundSubject = Omit<SubjectSummary, "match"> & { match: (typeof MATCHES)[number] };

export interface DefaultReport {
  applied: boolean;
  school: string | null;
  degree_plan: string | null;
  note: string;
}

export const DefaultReportSchema = z.object({
  applied: z.boolean().describe("Whether the results are narrowed to the student's full default (School and Degree Plan)."),
  school: z.string().nullable(),
  degree_plan: z.string().nullable(),
  note: z.string(),
});

export const SubjectSchema = z.object({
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

export interface SearchSubjectsInput {
  query: string;
  school?: string;
  degree_plan?: string;
  use_default?: boolean;
}

export interface SearchSubjectsResult {
  subjects: FoundSubject[];
  /** Underlying local match tier for each subject (preserving tier before `"live"` relabelling). */
  rawMatches: SubjectMatch[];
  default?: DefaultReport;
  note?: string;
}

/**
 * Resolves a Subject query using the 3-tier default strategy (`school+plan` → `school` → `all`)
 * with `liveLookup` fallback when the local index has no non-fuzzy match.
 * Shared by `find_subjects` and `prepare_practice_exam`.
 */
export async function searchSubjects(
  deps: { store: Store; liveLookup: LiveLookup },
  { query, school, degree_plan, use_default }: SearchSubjectsInput,
): Promise<SearchSubjectsResult> {
  const { store, liveLookup } = deps;
  const find = (): Found => {
    if (school !== undefined || degree_plan !== undefined || use_default === false) {
      return { subjects: store.findSubjects({ query, school, degreePlan: degree_plan }) };
    }
    return findWithDefault(store, query);
  };
  const local = find();
  // A strong local match keeps the search offline.
  if (local.subjects.some((s) => s.match !== "fuzzy")) {
    return { ...local, rawMatches: local.subjects.map((s) => s.match) };
  }

  const outcome = await liveLookup.lookup(query);
  if (outcome.state !== "added") {
    const note = noteFor(outcome, 0);
    return {
      ...local,
      rawMatches: local.subjects.map((s) => s.match),
      ...(note ? { note } : {}),
    };
  }
  const added = new Set(outcome.codes);
  const now = find();
  const rawMatches = now.subjects.map((s) => s.match);
  const subjects: FoundSubject[] = now.subjects.map((s) => (added.has(s.code) ? { ...s, match: "live" } : s));
  return {
    ...now,
    subjects,
    rawMatches,
    note: noteFor(outcome, subjects.filter((s) => s.match === "live").length),
  };
}

/** Number of newest uncached Exams to speculatively prefetch (TEXT-only) on a single-match `find_subjects`. */
const FIND_SUBJECTS_PREFETCH_COUNT = 3;

export const registerFindSubjects: RegisterTool = (server, { store, liveLookup, prefetch }) => {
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
        "Without school or degree_plan, results are the Subjects of the student's default School and Degree Plan " +
        "(see set_default); if none matches well there, the default School's, and if still none, every School's. `default` says which happened. " +
        "Pass school or degree_plan (list_degree_plans has exact names) to search elsewhere for this call only. " +
        "The same course under a new code in a later plan is a different Subject, so a name search can return " +
        "several Subjects with similar names: use their Degree Plans to tell them apart, or ask the student.",
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(1)
          .describe('Subject name (or part of it), e.g. "física", an acronym or shorthand, e.g. "EDA", "F1", "PRO1", or an official code, e.g. "240016".'),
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
              'e.g. "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)", shorthand like "GETI 2022" or "MEI", or part of it.',
          ),
        use_default: z
          .boolean()
          .optional()
          .describe("false: search every School, ignoring the student's default, for this call."),
      },
      outputSchema: {
        subjects: z
          .array(SubjectSchema)
          .describe("Matching Subjects, best match first (see each one's match). Empty if none match."),
        note: z
          .string()
          .optional()
          .describe("Present when Colzes asked UPCommons for Subjects missing from the index: what it found, or why it couldn't."),
        default: DefaultReportSchema
          .optional()
          .describe("The student's default School and Degree Plan and what it did here. Absent when school, degree_plan or use_default: false was passed, or the student wants none."),
      },
      // Reads UPCommons and adds metadata to the local index (a cache); never changes anything remote.
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ query, school, degree_plan, use_default }) => {
      const { rawMatches: _raw, ...result } = await searchSubjects(
        { store, liveLookup },
        { query, school, degree_plan, use_default },
      );
      if (prefetch) {
        const strong = result.subjects.filter((s) => s.match !== "fuzzy");
        if (strong.length === 1) {
          const listing = store.listExams({ subjectCode: strong[0]!.code, limit: 10 });
          if (listing) {
            const uncached = listing.exams
              .filter((e) => !e.cached)
              .slice(0, FIND_SUBJECTS_PREFETCH_COUNT)
              .map((e) => e.id);
            if (uncached.length > 0) prefetch.texts(uncached);
          }
        }
      }
      return structured(result);
    },
  );
};

type Found = {
  subjects: SubjectSummary[];
  default?: DefaultReport;
};

/** The student's own Subjects when the query matches them well enough, else their default School's, else everyone's, saying which. */
function findWithDefault(store: Store, query: string): Found {
  const stored = store.studentDefault();
  const all = store.findSubjects({ query });
  if (stored.state === "cleared") return { subjects: all };
  const { school, degreePlan } = applicable(stored);
  const report = (applied: boolean, note: string): DefaultReport => ({
    applied,
    school: stored.school,
    degree_plan: stored.degree_plan,
    note: [missingNote(stored), note].filter(Boolean).join(" "),
  });
  if (school === undefined && degreePlan === undefined) {
    // Nothing usable. Only nudge when there is a Subject for the student to choose.
    if (stored.state === "unset" && all.length === 0) return { subjects: all };
    return { subjects: all, default: report(false, SET_DEFAULT_HINT) };
  }
  const exact = (name: string | undefined) => (name === undefined ? undefined : { exact: name });
  const own = store.findSubjects({ query, school: exact(school), degreePlan: exact(degreePlan) });
  const ownCodes = new Set(own.map((s) => s.code));
  if (all[0]?.match === "code" && !ownCodes.has(all[0].code)) {
    return { subjects: all, default: report(false, "Not applied: the query is the exact code of a Subject outside the default.") };
  }
  if (!settles(own, all)) {
    if (school !== undefined && degreePlan !== undefined) {
      const bySchool = store.findSubjects({ query, school: exact(school) });
      if (settles(bySchool, all)) {
        const schoolCodes = new Set(bySchool.map((s) => s.code));
        const elsewhere = all.some((s) => !schoolCodes.has(s.code) && (s.match !== "fuzzy" || bySchool[0]?.match === "fuzzy"));
        return {
          subjects: bySchool,
          default: report(
            false,
            "Not applied in full: nothing matches well in the default Degree Plan, so these are Subjects from the default School" +
              (elsewhere ? "; other Subjects match in other Schools (use_default: false shows them)." : "."),
          ),
        };
      }
    }
    const note = all.length
      ? "Not applied: nothing matches well under the default, so these are Subjects from every School."
      : "Nothing matches, under the default or in any other School.";
    return { subjects: all, default: report(false, note) };
  }
  const elsewhere = all.some((s) => !ownCodes.has(s.code) && (s.match !== "fuzzy" || own[0]?.match === "fuzzy"));
  return {
    subjects: own,
    default: report(
      true,
      "Applied the student's default" +
        (elsewhere ? "; other Subjects match outside it (use_default: false shows them)." : "."),
    ),
  };
}

/**
 * Whether the default's matches answer the query. A `fragment` or `fuzzy` match
 * under the default doesn't beat a surer match outside it: "EDA" inside some
 * word of the student's degree must not hide the Subject called EDA.
 */
function settles(own: SubjectSummary[], all: SubjectSummary[]): boolean {
  if (!own[0]) return false;
  const tier = (s: SubjectSummary) => SUBJECT_MATCHES.indexOf(s.match);
  return tier(own[0]) < SUBJECT_MATCHES.indexOf("fragment") || tier(own[0]) <= tier(all[0] ?? own[0]);
}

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
