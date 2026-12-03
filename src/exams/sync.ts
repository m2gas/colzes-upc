import type { Session } from "../session/session.js";
import type { ExamSummary, Store } from "../store/store.js";
import { ExamReadError, type ExamReader } from "./reader.js";

/** Why an Exam was skipped or failed. */
export type SyncReason = "already_cached" | "needs_login" | "no_pdf" | "upcommons";

export interface ExamSyncOutcome {
  exam_id: string;
  title: string;
  access: ExamSummary["access"];
  outcome: "downloaded" | "skipped" | "failed";
  reason: SyncReason | null;
  message: string | null;
}

export interface SubjectSync {
  subject: { code: string; name: string };
  downloaded: number;
  skipped: number;
  failed: number;
  skipped_needing_login: number;
  /** Why restricted Exams couldn't be read and what to do (`colzes login`); null when none were skipped for it. */
  login_message: string | null;
  exams: ExamSyncOutcome[];
}

export interface SyncOptions {
  /** Called after each Exam, with how many are done out of the Subject's total. */
  onProgress?: (done: number, total: number, exam: ExamSyncOutcome) => Promise<void> | void;
  /** Stops before the next Exam (the agent cancelled the call). */
  signal?: AbortSignal;
}

const NEEDS_LOGIN = "Restricted to the UPC community: needs the student's UPCommons session (see login_message).";

/**
 * Downloads every Exam of one Subject that isn't on this machine yet, one at a
 * time through the shared `ExamReader`, so every request goes through the
 * throttled client and the cache stays the single source of "downloaded".
 *
 * Restricted Exams are skipped without a request while there's no usable
 * session; a session UPCommons stops accepting mid-sync turns the rest into
 * skips too. Neither counts as a failure: the student only needs `colzes login`.
 * Null when there's no such Subject.
 */
export async function syncSubject(
  subjectCode: string,
  deps: { store: Store; reader: ExamReader; session: Session },
  options: SyncOptions = {},
): Promise<SubjectSync | null> {
  const listing = deps.store.listExams({ subjectCode });
  if (!listing) return null;

  const outcomes: ExamSyncOutcome[] = [];
  const total = listing.exams.length;
  for (const exam of listing.exams) {
    if (options.signal?.aborted) break;
    const outcome = await syncOne(exam, deps);
    outcomes.push(outcome);
    await options.onProgress?.(outcomes.length, total, outcome);
  }

  const count = (o: ExamSyncOutcome["outcome"]) => outcomes.filter((e) => e.outcome === o).length;
  const needingLogin = outcomes.filter((e) => e.reason === "needs_login").length;
  return {
    subject: listing.subject,
    downloaded: count("downloaded"),
    skipped: count("skipped"),
    failed: count("failed"),
    skipped_needing_login: needingLogin,
    login_message: needingLogin ? deps.session.loginInstruction() : null,
    exams: outcomes,
  };
}

async function syncOne(
  exam: ExamSummary,
  { store, reader, session }: { store: Store; reader: ExamReader; session: Session },
): Promise<ExamSyncOutcome> {
  const base = { exam_id: exam.id, title: exam.title, access: exam.access };
  // Checked now, not from the listing: a get_exam meanwhile may have cached it.
  if (store.getExamContent(exam.id)) return { ...base, outcome: "skipped", reason: "already_cached", message: null };
  if (exam.access === "restricted" && !session.status().logged_in) {
    return { ...base, outcome: "skipped", reason: "needs_login", message: NEEDS_LOGIN };
  }
  try {
    await reader.read(exam.id, { priority: "background" });
    return { ...base, outcome: "downloaded", reason: null, message: null };
  } catch (err) {
    if (!(err instanceof ExamReadError)) throw err;
    if (err.reason === "needs_session") return { ...base, outcome: "skipped", reason: "needs_login", message: NEEDS_LOGIN };
    // not_found can't happen for an Exam we just listed; report it as UPCommons trouble if it ever does.
    const reason = err.reason === "no_pdf" ? "no_pdf" : "upcommons";
    return { ...base, outcome: "failed", reason, message: err.message };
  }
}
