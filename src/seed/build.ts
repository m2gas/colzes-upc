import type { UpcommonsClient } from "../upcommons/client.js";
import type { HarvestScope } from "../config.js";
import { toExamRecord, type ExamRecord } from "./exam-record.js";
import { renderSeed } from "./sql.js";

export interface BuildSeedResult {
  /** The seed, as SQL text ready to write to a file. */
  sql: string;
  summary: {
    exams: number;
    subjects: number;
    /** Items seen more than once (in several collections, or across shifting pages). */
    duplicatesSkipped: number;
    /** Exams kept without a Subject because UPCommons has no parseable course. */
    examsWithoutSubject: number;
    /**
     * Exams UPCommons said each scope holds (`totalElements` on its last page),
     * summed. Equal to `exams` plus `duplicatesSkipped` on a clean harvest.
     */
    reportedTotal: number;
  };
}

const PAGE_SIZE = 100;
/**
 * Oldest upload first, so an Exam added during a long harvest lands on the
 * last page instead of shifting every page after it (and an edited one keeps
 * its place). UPCommons' default order has no such guarantee.
 */
const HARVEST_SORT = "dc.date.accessioned,ASC";

/** Harvests every Exam in the configured scope from UPCommons' public API. */
export async function buildSeed(
  client: UpcommonsClient,
  scope: HarvestScope,
  options: { pageSize?: number; log?: (line: string) => void } = {},
): Promise<BuildSeedResult> {
  const pageSize = options.pageSize ?? PAGE_SIZE;
  const log = options.log ?? (() => {});
  const exams = new Map<string, ExamRecord>();
  let duplicatesSkipped = 0;
  let reportedTotal = 0;

  for (const { id, description } of scope.scopes) {
    let scopeTotal = 0;
    for (let page = 0, totalPages = 1; page < totalPages; page++) {
      const result = await client.searchExams({ scope: id, page, size: pageSize, sort: HARVEST_SORT });
      totalPages = result.page.totalPages;
      scopeTotal = result.page.totalElements;
      for (const item of result.items) {
        if (exams.has(item.uuid)) duplicatesSkipped++;
        else exams.set(item.uuid, toExamRecord(item));
      }
      log(`${description ?? id}: page ${page + 1}/${totalPages}, ${exams.size} Exams so far`);
    }
    reportedTotal += scopeTotal;
  }

  const records = [...exams.values()];
  return {
    sql: renderSeed(records, { label: scope.label, scopeIds: scope.scopes.map((s) => s.id) }),
    summary: {
      exams: records.length,
      subjects: new Set(records.flatMap((r) => (r.subject ? [r.subject.code] : []))).size,
      duplicatesSkipped,
      examsWithoutSubject: records.filter((r) => !r.subject).length,
      reportedTotal,
    },
  };
}
