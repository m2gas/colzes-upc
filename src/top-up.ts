import { toExamRecord, type ExamRecord } from "./seed/exam-record.js";
import type { Store, TopUpAttempt } from "./store/store.js";
import type { UpcommonsClient } from "./upcommons/client.js";

/**
 * Incremental top-up: adds Exams published in UPCommons after the newest one in
 * the store, so new Exams appear without a new release.
 *
 * "Newer" means a later `dc.date.accessioned`: the moment the item entered
 * UPCommons. It is set once and never changes, and UPCommons' discover API can
 * sort by it (`lastModified` is not a sort option there). `dc.date.issued` would
 * miss old Exams uploaded late.
 *
 * We page through the configured scopes newest-first and stop at the first
 * Exam accessioned before the store's newest. Equal timestamps are fetched and
 * deduped by id. All found Exams are added in one transaction, and only once
 * every scope was read to the end: a partial top-up would move the watermark
 * past Exams it never saw.
 */
export interface TopUpOptions {
  pageSize?: number;
  signal?: AbortSignal;
  /** Skip checking UPCommons when `last_sync_at` is newer than this many milliseconds. Default 0 (always check). */
  minAgeMs?: number;
}

export async function topUp(store: Store, client: UpcommonsClient, options: TopUpOptions = {}): Promise<TopUpAttempt> {
  options.signal?.throwIfAborted();
  const pageSize = options.pageSize ?? 100;
  const minAgeMs = options.minAgeMs ?? 0;
  const started_at = new Date().toISOString();
  const finish = (rest: Omit<TopUpAttempt, "started_at" | "finished_at">): TopUpAttempt => ({
    started_at,
    finished_at: new Date().toISOString(),
    ...rest,
  });

  const { scopeIds, newestAccessioned } = store.topUpWatermark();
  if (scopeIds.length === 0 || newestAccessioned === null) {
    const skipped = finish({
      state: "skipped",
      exams_added: 0,
      message: "The index has no seed to top up from; Colzes needs a seed built by `colzes build-seed`.",
    });
    store.recordTopUp(skipped);
    return skipped;
  }

  if (minAgeMs > 0) {
    const lastSyncAt = store.indexStatus().last_sync_at;
    if (lastSyncAt) {
      const ageMs = Date.now() - Date.parse(lastSyncAt);
      if (ageMs >= 0 && ageMs < minAgeMs) {
        const skipped = finish({
          state: "skipped",
          exams_added: 0,
          message: `The index was synced recently (${lastSyncAt}); skipping top-up.`,
        });
        store.recordTopUp(skipped);
        return skipped;
      }
    }
  }

  store.recordTopUp({ state: "running", started_at, finished_at: null, exams_added: null, message: null });
  let attempt: TopUpAttempt;
  try {
    const found = await findNewerExams(client, scopeIds, newestAccessioned, pageSize, options.signal);
    attempt = finish({ state: "succeeded", exams_added: store.addExams(found), message: null });
  } catch (err) {
    // Closed while waiting on UPCommons: the store is gone, nothing to record.
    if (options.signal?.aborted) throw err;
    attempt = finish({
      state: "failed",
      exams_added: 0,
      message: `Could not check UPCommons for new Exams; the index is as of the last sync. ${err instanceof Error ? err.message : String(err)}`,
    });
  }
  store.recordTopUp(attempt);
  return attempt;
}

async function findNewerExams(
  client: UpcommonsClient,
  scopeIds: string[],
  newestAccessioned: string,
  pageSize: number,
  signal: AbortSignal | undefined,
): Promise<ExamRecord[]> {
  const found = new Map<string, ExamRecord>();
  for (const scope of scopeIds) {
    scan: for (let page = 0, totalPages = 1; page < totalPages; page++) {
      const result = await client.searchExams(
        { scope, page, size: pageSize, sort: "dc.date.accessioned,DESC" },
        { signal, priority: "background" },
      );
      signal?.throwIfAborted();
      totalPages = result.page.totalPages;
      for (const item of result.items) {
        const record = toExamRecord(item);
        if (record.accessioned === null) continue;
        if (record.accessioned < newestAccessioned) break scan;
        found.set(record.id, record);
      }
    }
  }
  return [...found.values()];
}
