import { z } from "zod";
import { ExamReadError } from "../exams/reader.js";
import { cleanExamText, DEFAULT_MAX_CLEAN_CHARS, isCoverOnlyText } from "../exams/text-clean.js";
import { EXAM_KINDS, type ExamKind } from "../seed/title-parser.js";
import { searchWords } from "../store/search-text.js";
import type { ExamSummary, RelatedSubjectSummary } from "../store/store.js";
import { SUBJECT_MATCHES, type SubjectMatch } from "../store/subject-match.js";
import { structured, type RegisterTool } from "./context.js";
import { DefaultReportSchema, searchSubjects, SubjectSchema, type FoundSubject } from "./find-subjects.js";
import { KindFields, KindSchema, resolveLanguage } from "./list-exams.js";

const DEFAULT_MAX_EXAMS = 3;
const MAX_EXAMS_LIMIT = 10;
/** Extra candidate reads allowed when top picks are cover-only scans or wrong-kind Exams. */
const MAX_REPLACEMENTS = 3;
/** Check same-School same-folded-name older plan codes when the primary Subject has fewer than this many Exams. */
const RELATED_CODES_THRESHOLD = 5;
/** Auto-supplement candidates from older plan codes when the primary Subject has at most this many Exams. */
const SUPPLEMENT_PRIMARY_MAX_EXAMS = 1;

const pdfUri = (examId: string) => `colzes://exams/${examId}/pdf`;

const ResolvedSubjectSchema = z.object({
  code: z.string(),
  name: z.string(),
  schools: z.array(z.string()),
  degree_plans: z.array(z.string()),
  exam_count: z.number().int(),
});

const RelatedSubjectSchema = z.object({
  code: z.string(),
  name: z.string(),
  exam_count: z.number().int(),
  degree_plans: z.array(z.string()),
});

const PreparedExamSchema = z.object({
  exam_id: z.string().describe("Exam id; pass in save_practice_exam's source_exam_ids."),
  subject_code: z.string().describe("Official Subject code this Exam belongs to (may be an older plan code when supplemented)."),
  title: z.string().describe("Original UPCommons title, verbatim."),
  year: z.number().int().nullable().describe("Year of the issue date; null if UPCommons has none."),
  ...KindFields,
  languages: z.array(z.string()).describe("ISO 639-2 language codes: cat, spa, eng."),
  access: z.enum(["open", "restricted"]),
  upcommons_link: z.string().describe("The Exam's page in UPCommons."),
  pdf_resource_uri: z.string().describe("MCP resource URI of the original PDF (application/pdf)."),
  text: z.string().describe("Cleaned (or raw, when max_chars_per_exam=0) Exam text ready for composing questions."),
  text_source: z.enum(["upcommons", "extracted"]),
  truncated: z.boolean().describe("True when text was soft-capped at max_chars_per_exam."),
});

const KindCountsSchema = z.object(
  Object.fromEntries(EXAM_KINDS.map((k) => [k, z.number().int()])) as Record<ExamKind, z.ZodNumber>,
);

interface Candidate {
  exam: ExamSummary;
  subjectCode: string;
  fromRelated: boolean;
  order: number;
}

type PreparedExam = z.infer<typeof PreparedExamSchema>;

/**
 * `prepare_practice_exam`: composite one-call preparation tool for Practice Exams.
 * Resolves the Subject (3-tier default + live lookup), checks login locally with 0 HTTP,
 * selects the best candidate Exams, downloads & cleans them concurrently on the interactive
 * fast lane, and skips cover-only scans and wrong-kind Exams with up to +3 replacements.
 */
export const registerPreparePracticeExam: RegisterTool = (server, { store, reader, session, liveLookup, prefetch }) => {
  server.registerTool(
    "prepare_practice_exam",
    {
      title: "Prepare Exams for a Practice Exam",
      description:
        "One-call preparation for building a Practice Exam: resolves the Subject (using the student's default School " +
        "and Degree Plan with 3-tier fallback and live UPCommons lookup), checks login status locally without making " +
        "HTTP requests, selects the best candidate Exams (newest-first, preferring cached, matching kind, topic matches, " +
        "and at most one Exam with solutions unless prefer_solutions is true), downloads them concurrently on the fast " +
        "interactive lane, cleans boilerplate/repeated headers/duplicate permutations, and automatically replaces " +
        "cover-only scanned PDFs or wrong-kind Exams (up to +3 replacements). " +
        "Returns status 'ready' with cleaned Exam texts and source_exam_ids ready for save_practice_exam, " +
        "'needs_disambiguation' with candidate Subjects to clarify with the student, or 'needs_login' (0 HTTP) when " +
        "the needed Exams are restricted and the student isn't signed in (call the login tool, then retry).",
      inputSchema: {
        subject: z
          .string()
          .trim()
          .min(1)
          .describe('Subject name, shorthand/acronym (e.g. "F1", "PRO1", "EDA"), or official code (e.g. "240016").'),
        kind: KindSchema.optional().describe("Desired Exam kind (final, partial, resit, quiz). Unknown-kind Exams are checked after download."),
        topics: z
          .array(z.string().trim().min(1))
          .optional()
          .describe("Optional topic keywords to prioritize Exams whose title or cached text mentions them."),
        language: z.string().trim().min(1).optional().describe('Preferred Exam language: "cat", "spa", or "eng" (aliases accepted).'),
        year_from: z.number().int().optional().describe("Earliest year to include (inclusive)."),
        year_to: z.number().int().optional().describe("Latest year to include (inclusive)."),
        school: z.string().trim().min(1).optional().describe('Filter Subject lookup to this School (acronym or name fragment, e.g. "ETSEIB").'),
        degree_plan: z.string().trim().min(1).optional().describe('Filter Subject lookup to this Degree Plan (name or shorthand, e.g. "GETI 2022").'),
        use_default: z.boolean().optional().describe("false: ignore the student's default School and Degree Plan for this call."),
        max_exams: z
          .number()
          .int()
          .min(1)
          .max(MAX_EXAMS_LIMIT)
          .optional()
          .describe(`Maximum cleaned Exams to return. Default ${DEFAULT_MAX_EXAMS}, max ${MAX_EXAMS_LIMIT}.`),
        prefer_solutions: z
          .boolean()
          .optional()
          .describe("true: prefer Exams that include solutions instead of capping them at 1."),
        max_chars_per_exam: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe(`Soft character cap per cleaned Exam text. Default ${DEFAULT_MAX_CLEAN_CHARS}; pass 0 for full raw text without cleaning or truncation.`),
      },
      outputSchema: {
        status: z
          .enum(["ready", "needs_disambiguation", "needs_login"])
          .describe("ready: Exams are prepared; needs_disambiguation: ask the student to pick a Subject; needs_login: sign in first, then retry."),
        subject: ResolvedSubjectSchema.optional().describe("Resolved Subject (present for ready and needs_login)."),
        exams: z.array(PreparedExamSchema).optional().describe("Prepared Exams ready to compose from (present when status is ready)."),
        source_exam_ids: z
          .array(z.string())
          .optional()
          .describe("Ordered Exam ids matching `exams`, ready to pass as save_practice_exam's top-level source_exam_ids."),
        total_matching_exams: z.number().int().optional().describe("Total eligible candidate Exams under the active filters."),
        kind_counts: KindCountsSchema.optional().describe("Primary Subject's Exams per kind under every filter except kind."),
        skipped_scanned_ids: z
          .array(z.string())
          .optional()
          .describe("Exam ids skipped because their extracted text was empty or only a UPCommons cover sheet."),
        skipped_wrong_kind_ids: z
          .array(z.string())
          .optional()
          .describe("Exam ids skipped because their downloaded header revealed a different kind than requested."),
        related_older_codes: z
          .array(RelatedSubjectSchema)
          .optional()
          .describe("Same-School Subjects with the same folded name (older plan codes), checked when primary has < 5 Exams."),
        supplemented_from_older_codes: z
          .array(z.string())
          .optional()
          .describe("Older plan Subject codes whose Exams were included because the primary Subject had <= 1 Exam."),
        candidates: z
          .array(SubjectSchema)
          .optional()
          .describe("Candidate Subjects when status is needs_disambiguation."),
        blocked_exam_ids: z
          .array(z.string())
          .optional()
          .describe("Restricted uncached Exam ids blocked while logged out (queued for post-login prefetch)."),
        default: DefaultReportSchema.optional().describe("How the student's default School and Degree Plan affected Subject resolution."),
        message: z.string().optional().describe("Actionable guidance when status is needs_disambiguation or needs_login."),
        note: z.string().optional().describe("Extra context (e.g. live lookup, unrecognized language, older codes supplemented, or partial results)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (
      {
        subject: subjectQuery,
        kind,
        topics,
        language,
        year_from,
        year_to,
        school,
        degree_plan,
        use_default,
        max_exams,
        prefer_solutions,
        max_chars_per_exam,
      },
      extra,
    ) => {
      const target = max_exams ?? DEFAULT_MAX_EXAMS;
      const preferSolutions = prefer_solutions === true;
      const maxChars = max_chars_per_exam ?? DEFAULT_MAX_CLEAN_CHARS;
      const notes: string[] = [];

      // 1. Resolve Subject using the 3-tier default strategy + liveLookup fallback.
      const found = await searchSubjects(
        { store, liveLookup },
        { query: subjectQuery, school, degree_plan, use_default },
      );
      if (found.note) notes.push(found.note);

      const resolved = pickSingleSubject(found.subjects, found.rawMatches);
      if (!resolved) {
        const hasFuzzyOnly = found.subjects.length > 0 && found.subjects.every((s) => s.match === "fuzzy");
        const message =
          found.subjects.length === 0
            ? `No Subject matched "${subjectQuery}". Ask the student for the Subject's full name, official code, or School/Degree Plan.`
            : hasFuzzyOnly
              ? `Only approximate (fuzzy) matches were found for "${subjectQuery}". Confirm which Subject the student meant and call prepare_practice_exam with its code.`
              : `Multiple Subjects matched "${subjectQuery}". Ask the student which Subject (or School/Degree Plan) they want, then call prepare_practice_exam with its code.`;
        return structured({
          status: "needs_disambiguation" as const,
          message,
          candidates: found.subjects.slice(0, 10),
          ...(found.default ? { default: found.default } : {}),
          ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
        });
      }

      const subjectInfo = {
        code: resolved.code,
        name: resolved.name,
        schools: resolved.schools,
        degree_plans: resolved.degree_plans,
        exam_count: resolved.exam_count,
      };

      // 2. Check same-School same-folded-name related older codes when primary has < 5 Exams.
      const relatedOlder: RelatedSubjectSummary[] =
        resolved.exam_count < RELATED_CODES_THRESHOLD ? store.findRelatedSubjects(resolved.code) : [];
      const shouldSupplement = resolved.exam_count <= SUPPLEMENT_PRIMARY_MAX_EXAMS && relatedOlder.length > 0;

      // 3. Gather eligible candidates (keeping `unknown`-kind Exams when a specific `kind` is asked).
      const { code: lang, note: langNote } = resolveLanguage(language);
      const primaryListing = store.listExams({
        subjectCode: resolved.code,
        yearFrom: year_from,
        yearTo: year_to,
        language: lang,
        limit: 0,
      });
      if (!primaryListing) {
        return structured({
          status: "needs_disambiguation" as const,
          message: `Resolved Subject "${resolved.code}" has no Exams in the index.`,
          candidates: [],
          ...(found.default ? { default: found.default } : {}),
        });
      }

      const candidates: Candidate[] = [];
      const addFromListing = (code: string, exams: ExamSummary[], fromRelated: boolean) => {
        for (const exam of exams) {
          if (!eligibleForKind(exam, kind)) continue;
          candidates.push({ exam, subjectCode: code, fromRelated, order: candidates.length });
        }
      };

      addFromListing(resolved.code, primaryListing.exams, false);
      const supplementedCodesChecked: string[] = [];
      if (shouldSupplement) {
        for (const rel of relatedOlder) {
          const relListing = store.listExams({
            subjectCode: rel.code,
            yearFrom: year_from,
            yearTo: year_to,
            language: lang,
            limit: 0,
          });
          if (!relListing || relListing.exams.length === 0) continue;
          const beforeCount = candidates.length;
          addFromListing(rel.code, relListing.exams, true);
          if (candidates.length > beforeCount) supplementedCodesChecked.push(rel.code);
        }
      }

      if (langNote && candidates.length === 0) notes.push(langNote);

      // 4. Score optional topic matches via FTS5 across titles + cached texts (0 HTTP).
      const topicScores = computeTopicScores(
        store,
        topics,
        [resolved.code, ...supplementedCodesChecked],
        { yearFrom: year_from, yearTo: year_to, language: lang },
      );

      // 5. Rank candidates (newest-first, preferring cached, matching kind, topic matches, <=1 includes_solutions unless prefer_solutions).
      const ordered = orderCandidates(candidates, { kind, preferSolutions, topicScores });

      // 6. Local session pre-check (0 HTTP): fail fast when needed candidates are restricted + uncached while logged out.
      const loggedIn = session.status().logged_in;
      const readable = ordered.filter((c) => c.exam.cached || c.exam.access === "open");
      const blocked = ordered.filter((c) => !c.exam.cached && c.exam.access === "restricted");
      const neededCount = Math.min(target, ordered.length);

      if (!loggedIn && blocked.length > 0 && readable.length < neededCount) {
        const blockedIds = blocked.slice(0, target + MAX_REPLACEMENTS).map((c) => c.exam.id);
        prefetch?.queueOnLogin(blockedIds);
        return structured({
          status: "needs_login" as const,
          subject: subjectInfo,
          message:
            `${blocked.length} needed Exam(s) for ${resolved.name} (${resolved.code}) are restricted to the UPC community ` +
            `and not cached locally. ${session.loginInstruction()} Then call prepare_practice_exam again.`,
          blocked_exam_ids: blockedIds,
          ...(relatedOlder.length > 0 ? { related_older_codes: relatedOlder } : {}),
          ...(found.default ? { default: found.default } : {}),
          ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
        });
      }

      // When logged out and enough readable (open/cached) candidates exist, read only those.
      const candidatesToTry = loggedIn ? ordered : readable;

      // 7. Read candidates concurrently on the interactive lane, cleaning text and replacing scans / wrong-kind Exams (up to +3).
      const readyExams: PreparedExam[] = [];
      const skippedScannedIds: string[] = [];
      const skippedWrongKindIds: string[] = [];
      const needsLoginIds: string[] = [];
      const failedIds: string[] = [];

      const maxAttempts = Math.min(candidatesToTry.length, target + MAX_REPLACEMENTS);
      let cursor = 0;

      while (readyExams.length < target && cursor < maxAttempts) {
        if (extra.signal?.aborted) break;
        const batchSize = Math.min(target - readyExams.length, maxAttempts - cursor);
        const batch = candidatesToTry.slice(cursor, cursor + batchSize);
        cursor += batch.length;

        const results = await Promise.all(
          batch.map(async (candidate) => {
            try {
              const content = await reader.read(candidate.exam.id, {
                priority: "interactive",
                signal: extra.signal,
              });
              const actualKind = store.getExamKind(candidate.exam.id) ?? {
                kind: candidate.exam.kind,
                sequence: candidate.exam.sequence,
                includes_solutions: candidate.exam.includes_solutions,
                kind_source: candidate.exam.kind_source,
              };
              const cleaned =
                maxChars === 0
                  ? { text: content.text, truncated: false, is_scanned: isCoverOnlyText(content.text) }
                  : cleanExamText(content.text, { language: lang, maxChars });
              return { ok: true as const, candidate, content, actualKind, cleaned };
            } catch (err) {
              return { ok: false as const, candidate, err };
            }
          }),
        );

        for (const r of results) {
          if (!r.ok) {
            if (r.err instanceof ExamReadError && r.err.reason === "needs_session") {
              needsLoginIds.push(r.candidate.exam.id);
            } else {
              failedIds.push(r.candidate.exam.id);
            }
            continue;
          }

          if (r.cleaned.is_scanned) {
            skippedScannedIds.push(r.candidate.exam.id);
            continue;
          }

          if (kind !== undefined && kind !== "unknown" && r.actualKind.kind !== "unknown" && r.actualKind.kind !== kind) {
            skippedWrongKindIds.push(r.candidate.exam.id);
            continue;
          }

          readyExams.push({
            exam_id: r.candidate.exam.id,
            subject_code: r.candidate.subjectCode,
            title: r.candidate.exam.title,
            year: r.candidate.exam.year,
            kind: r.actualKind.kind,
            sequence: r.actualKind.sequence,
            includes_solutions: r.actualKind.includes_solutions,
            kind_source: r.actualKind.kind_source,
            languages: r.candidate.exam.languages,
            access: r.candidate.exam.access,
            upcommons_link: r.candidate.exam.url,
            pdf_resource_uri: pdfUri(r.candidate.exam.id),
            text: r.cleaned.text,
            text_source: r.content.text_source,
            truncated: r.cleaned.truncated,
          });
        }
      }

      // If no Exam succeeded and login is blocking restricted Exams (either session revoked mid-call or open Exams were all scanned/wrong-kind), surface needs_login.
      if (readyExams.length === 0 && (needsLoginIds.length > 0 || (!session.status().logged_in && blocked.length > 0))) {
        const allBlockedIds = unique([
          ...needsLoginIds,
          ...blocked.map((c) => c.exam.id),
        ]).slice(0, target + MAX_REPLACEMENTS);
        prefetch?.queueOnLogin(allBlockedIds);
        return structured({
          status: "needs_login" as const,
          subject: subjectInfo,
          message:
            `Could not read restricted Exams for ${resolved.name} (${resolved.code}). ` +
            `${session.loginInstruction()} Then call prepare_practice_exam again.`,
          blocked_exam_ids: allBlockedIds,
          ...(relatedOlder.length > 0 ? { related_older_codes: relatedOlder } : {}),
          ...(found.default ? { default: found.default } : {}),
          ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
        });
      }

      const supplementedUsed = unique(
        readyExams.filter((e) => e.subject_code.toLowerCase() !== resolved.code.toLowerCase()).map((e) => e.subject_code),
      );
      if (supplementedUsed.length > 0) {
        notes.push(
          `Primary Subject ${resolved.code} has only ${resolved.exam_count} Exam(s), so Exams from same-School older plan code(s) (${supplementedUsed.join(", ")}) were included.`,
        );
      }
      if (needsLoginIds.length > 0) {
        notes.push(`Some restricted Exams could not be read (${session.loginInstruction()}).`);
      }
      if (failedIds.length > 0) {
        notes.push(`${failedIds.length} candidate Exam(s) could not be downloaded from UPCommons.`);
      }
      if (readyExams.length === 0 && candidates.length === 0 && !langNote) {
        notes.push(`No Exams matched the requested filters for ${resolved.name} (${resolved.code}).`);
      } else if (readyExams.length === 0 && skippedScannedIds.length > 0) {
        notes.push(
          `All ${skippedScannedIds.length} candidate Exam(s) appeared to be scanned cover-only PDFs with no extractable text; inspect their PDF resources directly.`,
        );
      }

      return structured({
        status: "ready" as const,
        subject: subjectInfo,
        exams: readyExams,
        source_exam_ids: readyExams.map((e) => e.exam_id),
        total_matching_exams: ordered.length,
        kind_counts: primaryListing.kind_counts,
        skipped_scanned_ids: skippedScannedIds,
        skipped_wrong_kind_ids: skippedWrongKindIds,
        ...(relatedOlder.length > 0 ? { related_older_codes: relatedOlder } : {}),
        ...(supplementedUsed.length > 0 ? { supplemented_from_older_codes: supplementedUsed } : {}),
        ...(found.default ? { default: found.default } : {}),
        ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
      });
    },
  );
};

/**
 * Resolves a single unambiguous Subject from ranked search results, or returns
 * null when the agent should ask the student to disambiguate.
 */
function pickSingleSubject(subjects: FoundSubject[], rawMatches: SubjectMatch[]): FoundSubject | null {
  const strong: { subject: FoundSubject; rawMatch: SubjectMatch }[] = [];
  for (let i = 0; i < subjects.length; i++) {
    const subject = subjects[i]!;
    if (subject.match === "fuzzy") continue;
    strong.push({ subject, rawMatch: rawMatches[i] ?? "fragment" });
  }
  if (strong.length === 0) return null;
  if (strong.length === 1) return strong[0]!.subject;

  const first = strong[0]!;
  const second = strong[1]!;
  if (first.rawMatch === "code") return first.subject;
  if (first.rawMatch === "name" && second.rawMatch !== "name") return first.subject;
  if (first.rawMatch === "acronym" && second.rawMatch !== "acronym") return first.subject;
  if (first.rawMatch === "prefix" && SUBJECT_MATCHES.indexOf(second.rawMatch) > SUBJECT_MATCHES.indexOf("words")) {
    return first.subject;
  }
  return null;
}

function eligibleForKind(exam: ExamSummary, kind: ExamKind | undefined): boolean {
  if (kind === undefined) return true;
  if (kind === "unknown") return exam.kind === "unknown";
  return exam.kind === kind || exam.kind === "unknown";
}

function computeTopicScores(
  store: Parameters<RegisterTool>[1]["store"],
  topics: string[] | undefined,
  subjectCodes: string[],
  filters: { yearFrom?: number; yearTo?: number; language?: string },
): Map<string, number> {
  const scores = new Map<string, number>();
  if (!topics || topics.length === 0) return scores;

  for (const topic of topics) {
    const words = searchWords(topic);
    if (words.length === 0) continue;
    const matchedThisTopic = new Set<string>();
    for (const subjectCode of subjectCodes) {
      const result = store.searchExams({
        words,
        subjectCode,
        yearFrom: filters.yearFrom,
        yearTo: filters.yearTo,
        language: filters.language,
      });
      if (!result) continue;
      for (const hit of result.exams) matchedThisTopic.add(hit.id);
    }
    for (const id of matchedThisTopic) {
      scores.set(id, (scores.get(id) ?? 0) + 1);
    }
  }
  return scores;
}

function orderCandidates(
  candidates: Candidate[],
  options: { kind?: ExamKind; preferSolutions: boolean; topicScores: Map<string, number> },
): Candidate[] {
  const { kind, preferSolutions, topicScores } = options;
  const kindRank = (e: ExamSummary) => (kind !== undefined && kind !== "unknown" && e.kind === kind ? 1 : 0);

  const sorted = [...candidates].sort((a, b) => {
    if (a.fromRelated !== b.fromRelated) return a.fromRelated ? 1 : -1;
    const kr = kindRank(b.exam) - kindRank(a.exam);
    if (kr !== 0) return kr;
    const tr = (topicScores.get(b.exam.id) ?? 0) - (topicScores.get(a.exam.id) ?? 0);
    if (tr !== 0) return tr;
    if (preferSolutions && a.exam.includes_solutions !== b.exam.includes_solutions) {
      return a.exam.includes_solutions ? -1 : 1;
    }
    if (a.exam.cached !== b.exam.cached) return a.exam.cached ? -1 : 1;
    const yr = (b.exam.year ?? -1) - (a.exam.year ?? -1);
    if (yr !== 0) return yr;
    return a.order - b.order;
  });

  if (preferSolutions) return sorted;

  // Keep at most 1 Exam with `includes_solutions: true` ahead of non-solution Exams;
  // defer extra solution Exams to the tail as a fallback if too few others exist.
  const preferred: Candidate[] = [];
  const deferredSolutions: Candidate[] = [];
  let solutionCount = 0;
  for (const c of sorted) {
    if (!c.exam.includes_solutions) {
      preferred.push(c);
    } else if (solutionCount < 1) {
      preferred.push(c);
      solutionCount++;
    } else {
      deferredSolutions.push(c);
    }
  }
  return [...preferred, ...deferredSolutions];
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
