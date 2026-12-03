import { randomBytes } from "node:crypto";
import type { PracticeExamPage } from "./practice-exam-page.js";

/** One Practice Exam saved during this server session. */
export interface SavedPracticeExamRecord {
  path: string;
  url: string;
  page: PracticeExamPage;
}

/** Generates a URL-safe opaque session handle for a saved Practice Exam. */
export function createPracticeExamHandle(): string {
  return randomBytes(12).toString("base64url");
}

/** Session-scoped registry mapping opaque `exam_handle` tokens to saved Practice Exams. */
export interface PracticeExamSessionStore {
  register(record: SavedPracticeExamRecord, handle?: string): string;
  get(handle: string): SavedPracticeExamRecord | undefined;
  update(handle: string, page: PracticeExamPage): SavedPracticeExamRecord | undefined;
}

const DEFAULT_MAX_ENTRIES = 50;

function clonePage(page: PracticeExamPage): PracticeExamPage {
  return {
    ...page,
    ...(page.liveSolutions ? { liveSolutions: { ...page.liveSolutions } } : {}),
    questions: page.questions.map((q) => ({
      ...q,
      sources: q.sources.map((s) => ({ ...s })),
    })),
  };
}

/**
 * In-memory registry of Practice Exams created by `save_practice_exam` in this
 * server session. Guarantees `add_practice_exam_solutions` can only rewrite
 * files Colzes created in this session (never arbitrary paths).
 */
export class PracticeExamRegistry implements PracticeExamSessionStore {
  private readonly entries = new Map<string, SavedPracticeExamRecord>();
  private readonly maxEntries: number;

  constructor(maxEntries = DEFAULT_MAX_ENTRIES) {
    this.maxEntries = Math.max(1, maxEntries);
  }

  get size(): number {
    return this.entries.size;
  }

  register(record: SavedPracticeExamRecord, providedHandle?: string): string {
    const handle = providedHandle && providedHandle.length > 0 ? providedHandle : createPracticeExamHandle();
    this.entries.set(handle, {
      path: record.path,
      url: record.url,
      page: clonePage(record.page),
    });
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
    return handle;
  }

  get(handle: string): SavedPracticeExamRecord | undefined {
    const record = this.entries.get(handle);
    if (!record) return undefined;
    return {
      path: record.path,
      url: record.url,
      page: clonePage(record.page),
    };
  }

  update(handle: string, page: PracticeExamPage): SavedPracticeExamRecord | undefined {
    const existing = this.entries.get(handle);
    if (!existing) return undefined;
    const updated: SavedPracticeExamRecord = {
      path: existing.path,
      url: existing.url,
      page: clonePage(page),
    };
    // Refresh recency so actively updated exams stay in the bounded registry.
    this.entries.delete(handle);
    this.entries.set(handle, updated);
    return {
      path: updated.path,
      url: updated.url,
      page: clonePage(updated.page),
    };
  }
}
