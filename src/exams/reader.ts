import type { CachedExamContent, ExamRef, Store } from "../store/store.js";
import {
  UpcommonsError,
  type ExamFiles,
  type RequestOptions,
  type RequestPriority,
  type UpcommonsClient,
} from "../upcommons/client.js";
import type { DSpaceBitstream } from "../upcommons/types.js";
import { extractPdfText } from "./pdf-text.js";

/**
 * Session status and refusal wording (`Session` implements it): lets `ExamReader`
 * fail fast locally when logged out and explain how to sign in.
 */
export interface LoginAdvice {
  status(): { logged_in: boolean };
  loginInstruction(): string;
}

export interface ExamReaderOptions {
  /** Minimum interval before re-attempting background prefetch for the same Exam. Default 10 minutes. */
  prefetchCooldownMs?: number;
  /** Clock for cooldown checks (tests may override). */
  now?: () => number;
}

export interface ExamReadOptions {
  /** UPCommons traffic lane. Defaults to `"interactive"` for user-facing reads. */
  priority?: RequestPriority;
  /** Optional abort signal for this read's HTTP requests. */
  signal?: AbortSignal;
}

const DEFAULT_PREFETCH_COOLDOWN_MS = 10 * 60_000;

/** A read that can't succeed, with a message written for the agent. */
export class ExamReadError extends Error {
  constructor(
    message: string,
    readonly reason: "not_found" | "no_pdf" | "needs_session" | "upcommons",
  ) {
    super(message);
    this.name = "ExamReadError";
  }
}

export interface ExamContent extends CachedExamContent {
  exam: ExamRef;
}

/**
 * Reads Exams: downloads one from UPCommons the first time, then serves it from
 * the store with no HTTP at all. Text comes from UPCommons' TEXT bundle when it
 * has one, otherwise from our own extraction of the PDF.
 *
 * Content access goes only through `UpcommonsClient`, so adding a session
 * (ticket 06) or swapping in a hosted variant changes nothing here.
 */
export class ExamReader {
  private readonly inFlight = new Map<string, Promise<ExamContent | null>>();
  private readonly pdfInFlight = new Map<string, Promise<Uint8Array>>();
  private readonly pdfBitstreamIds = new Map<string, string>();
  private readonly prefetchAttemptedAt = new Map<string, number>();
  private readonly prefetchCooldownMs: number;
  private readonly now: () => number;

  constructor(
    private readonly store: Store,
    private readonly upcommons: UpcommonsClient,
    private readonly session: LoginAdvice,
    options: ExamReaderOptions = {},
  ) {
    this.prefetchCooldownMs = options.prefetchCooldownMs ?? DEFAULT_PREFETCH_COOLDOWN_MS;
    this.now = options.now ?? (() => Date.now());
  }

  /** The Exam's text, downloading and caching it on first read. */
  async read(examId: string, options: ExamReadOptions = {}): Promise<ExamContent> {
    const reqOptions: RequestOptions = { priority: options.priority ?? "interactive", signal: options.signal };
    const exam = this.store.getExam(examId);
    if (!exam) {
      throw new ExamReadError(`No Exam with id "${examId}" in the index. Get Exam ids from list_exams or search_exams.`, "not_found");
    }
    const cached = this.store.getExamContent(exam.id);
    if (cached) return { exam, ...cached };

    if (exam.access === "restricted" && !this.session.status().logged_in) {
      throw needsSessionError(exam, this.session);
    }

    // Two simultaneous reads (or a read joining a background prefetch) share one download.
    const existing = this.inFlight.get(exam.id);
    if (existing) {
      const content = await existing;
      if (content) return content;
      // A TEXT-only prefetch found no TEXT (or was skipped/failed); re-check cache & auth before full download.
      const cachedAfter = this.store.getExamContent(exam.id);
      if (cachedAfter) return { exam, ...cachedAfter };
      if (exam.access === "restricted" && !this.session.status().logged_in) {
        throw needsSessionError(exam, this.session);
      }
    }

    let pending = this.inFlight.get(exam.id);
    if (!pending) {
      const created: Promise<ExamContent> = this.download(exam, reqOptions).finally(() => {
        if (this.inFlight.get(exam.id) === created) this.inFlight.delete(exam.id);
      });
      this.inFlight.set(exam.id, created);
      pending = created;
    }
    const content = await pending;
    if (content) return content;
    return this.download(exam, reqOptions);
  }

  /** The Exam's PDF, downloading and keeping it the first time it is asked for. */
  async readPdf(examId: string, options: ExamReadOptions = {}): Promise<{ exam: ExamRef; pdf: Uint8Array }> {
    const reqOptions: RequestOptions = { priority: options.priority ?? "interactive", signal: options.signal };
    const { exam } = await this.read(examId, options);
    const kept = this.store.readExamPdf(exam.id);
    if (kept) return { exam, pdf: kept };

    if (exam.access === "restricted" && !this.session.status().logged_in) {
      throw needsSessionError(exam, this.session);
    }

    let pending = this.pdfInFlight.get(exam.id);
    if (!pending) {
      pending = this.downloadPdf(exam, reqOptions).finally(() => this.pdfInFlight.delete(exam.id));
      this.pdfInFlight.set(exam.id, pending);
    }
    return { exam, pdf: await pending };
  }

  /**
   * Fire-and-forget speculative TEXT-only prefetch: caches UPCommons' TEXT
   * bundle when available, skips PDF fallback, skips restricted Exams while
   * logged out, deduplicates via `inFlight`, enforces a 10-minute per-Exam
   * cooldown, and silently ignores all errors.
   */
  prefetchTexts(examIds: string[], signal?: AbortSignal): void {
    if (signal?.aborted || examIds.length === 0) return;
    void this.runPrefetch(examIds, signal).catch(() => {});
  }

  private async runPrefetch(examIds: string[], signal?: AbortSignal): Promise<void> {
    for (const examId of examIds) {
      if (signal?.aborted) return;
      if (this.inFlight.has(examId)) continue;
      const last = this.prefetchAttemptedAt.get(examId);
      if (last !== undefined && this.now() - last < this.prefetchCooldownMs) continue;

      const exam = this.store.getExam(examId);
      if (!exam) continue;
      if (this.store.getExamContent(exam.id)) continue;
      if (exam.access === "restricted" && !this.session.status().logged_in) continue;

      this.prefetchAttemptedAt.set(exam.id, this.now());
      const task: Promise<ExamContent | null> = this.prefetchOne(exam, signal).finally(() => {
        if (this.inFlight.get(exam.id) === task) this.inFlight.delete(exam.id);
      });
      this.inFlight.set(exam.id, task);
      await task;
    }
  }

  private async prefetchOne(exam: ExamRef, signal?: AbortSignal): Promise<ExamContent | null> {
    const reqOptions: RequestOptions = { priority: "background", signal };
    try {
      const files = await this.upcommons.listFiles(exam.id, reqOptions);
      if (signal?.aborted) {
        this.prefetchAttemptedAt.delete(exam.id);
        return null;
      }
      const pdfFile = this.pdfOf(files, exam);
      const text = await this.upcommonsText(files, pdfFile.name, reqOptions);
      if (signal?.aborted) {
        this.prefetchAttemptedAt.delete(exam.id);
        return null;
      }
      if (!text.trim()) return null;
      const pdfSize = pdfFile.sizeBytes ?? 0;
      this.store.saveExamContent(exam.id, { text, textSource: "upcommons", pdfSize });
      return { exam, text, text_source: "upcommons", pdf_size: pdfSize };
    } catch (err) {
      // If aborted or session was revoked mid-prefetch, let a later prefetch retry immediately.
      if (signal?.aborted || (err instanceof UpcommonsError && (err.status === 401 || err.status === 403))) {
        this.prefetchAttemptedAt.delete(exam.id);
      }
      return null;
    }
  }

  /**
   * Text first: with a TEXT bundle that is two requests and no PDF, which is
   * most of an Exam's bytes. The PDF is fetched when there's no text without
   * it, or later by `readPdf`.
   */
  private async download(exam: ExamRef, reqOptions: RequestOptions): Promise<ExamContent> {
    try {
      const files = await this.upcommons.listFiles(exam.id, reqOptions);
      const pdfFile = this.pdfOf(files, exam);
      let text = await this.upcommonsText(files, pdfFile.name, reqOptions);
      let textSource: CachedExamContent["text_source"] = "upcommons";
      let pdfSize = pdfFile.sizeBytes ?? 0;
      if (!text.trim()) {
        const { bytes: pdf } = await this.upcommons.downloadBitstream(pdfFile.uuid, reqOptions);
        this.store.saveExamPdf(exam.id, pdf);
        pdfSize = pdf.byteLength;
        text = await extractPdfText(pdf);
        textSource = "extracted";
      }
      this.store.saveExamContent(exam.id, { text, textSource, pdfSize });
      return { exam, text, text_source: textSource, pdf_size: pdfSize };
    } catch (err) {
      throw toReadError(err, exam, this.session);
    }
  }

  private async downloadPdf(exam: ExamRef, reqOptions: RequestOptions): Promise<Uint8Array> {
    try {
      let bitstreamId = this.pdfBitstreamIds.get(exam.id);
      if (!bitstreamId) {
        bitstreamId = this.pdfOf(await this.upcommons.listFiles(exam.id, reqOptions), exam).uuid;
      }
      const { bytes } = await this.upcommons.downloadBitstream(bitstreamId, reqOptions);
      this.store.saveExamPdf(exam.id, bytes);
      return bytes;
    } catch (err) {
      throw toReadError(err, exam, this.session);
    }
  }

  private pdfOf(files: ExamFiles, exam: ExamRef): DSpaceBitstream {
    const file = pickPdf(files.get("ORIGINAL") ?? []);
    if (!file) throw new ExamReadError(`UPCommons has no PDF for Exam "${exam.title}". See ${exam.uri}`, "no_pdf");
    this.pdfBitstreamIds.set(exam.id, file.uuid);
    return file;
  }

  /** UPCommons' extracted text for the PDF in the TEXT bundle, skipping 0-byte files. */
  private async upcommonsText(files: ExamFiles, pdfName: string, reqOptions: RequestOptions): Promise<string> {
    const file = pickTextBitstream(files.get("TEXT") ?? [], pdfName);
    if (!file) return "";
    const { bytes } = await this.upcommons.downloadBitstream(file.uuid, reqOptions);
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** The Exam's PDF among the ORIGINAL files; usually the only one. */
function pickPdf(files: DSpaceBitstream[]): DSpaceBitstream | undefined {
  return files.find((f) => /\.pdf$/i.test(f.name)) ?? files[0];
}

/**
 * Picks the best non-empty TEXT bitstream for `pdfName`, skipping 0-byte files:
 * exact `${pdfName}.txt`, case-insensitive `${pdfName}.txt`, stem `.txt`,
 * largest `.txt`, or the sole file if only one non-empty file exists.
 */
function pickTextBitstream(files: DSpaceBitstream[], pdfName: string): DSpaceBitstream | undefined {
  const nonEmpty = files.filter((f) => f.sizeBytes !== 0);
  if (nonEmpty.length === 0) return undefined;

  const exactName = `${pdfName}.txt`;
  const exact = nonEmpty.find((f) => f.name === exactName);
  if (exact) return exact;

  const lowerExact = exactName.toLowerCase();
  const caseInsensitive = nonEmpty.find((f) => f.name.toLowerCase() === lowerExact);
  if (caseInsensitive) return caseInsensitive;

  const stemName = `${pdfName.replace(/\.pdf$/i, "")}.txt`.toLowerCase();
  const stem = nonEmpty.find((f) => f.name.toLowerCase() === stemName);
  if (stem) return stem;

  const txts = nonEmpty.filter((f) => /\.txt$/i.test(f.name));
  if (txts.length > 0) {
    return txts.reduce((best, cur) => ((cur.sizeBytes ?? -1) > (best.sizeBytes ?? -1) ? cur : best));
  }

  return nonEmpty.length === 1 ? nonEmpty[0] : undefined;
}

function needsSessionError(exam: ExamRef, login: LoginAdvice): ExamReadError {
  return new ExamReadError(
    `Exam "${exam.title}" is restricted to the UPC community and needs the student's UPCommons session. ` +
      `${login.loginInstruction()} Searching, listing and open-access Exams work without a session. See ${exam.uri}`,
    "needs_session",
  );
}

function toReadError(err: unknown, exam: ExamRef, login: LoginAdvice): Error {
  if (err instanceof ExamReadError) return err;
  if (err instanceof UpcommonsError && (err.status === 401 || err.status === 403)) {
    return needsSessionError(exam, login);
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new ExamReadError(`Could not download Exam "${exam.title}" from UPCommons: ${detail}`, "upcommons");
}
