import type { CachedExamContent, ExamRef, Store } from "../store/store.js";
import { UpcommonsError, type ExamFiles, type UpcommonsClient } from "../upcommons/client.js";
import type { DSpaceBitstream } from "../upcommons/types.js";
import { extractPdfText } from "./pdf-text.js";

/** Explains why UPCommons refused a restricted read and how to fix it (`Session.loginInstruction`). */
export interface LoginAdvice {
  loginInstruction(): string;
}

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
  private readonly inFlight = new Map<string, Promise<ExamContent>>();
  private readonly pdfInFlight = new Map<string, Promise<Uint8Array>>();

  constructor(
    private readonly store: Store,
    private readonly upcommons: UpcommonsClient,
    private readonly login: LoginAdvice,
  ) {}

  /** The Exam's text, downloading and caching it on first read. */
  async read(examId: string): Promise<ExamContent> {
    const exam = this.store.getExam(examId);
    if (!exam) {
      throw new ExamReadError(`No Exam with id "${examId}" in the index. Get Exam ids from list_exams or search_exams.`, "not_found");
    }
    const cached = this.store.getExamContent(exam.id);
    if (cached) return { exam, ...cached };

    // Two simultaneous reads of the same Exam share one download.
    let pending = this.inFlight.get(exam.id);
    if (!pending) {
      pending = this.download(exam).finally(() => this.inFlight.delete(exam.id));
      this.inFlight.set(exam.id, pending);
    }
    return pending;
  }

  /** The Exam's PDF, downloading and keeping it the first time it is asked for. */
  async readPdf(examId: string): Promise<{ exam: ExamRef; pdf: Uint8Array }> {
    const { exam } = await this.read(examId);
    const kept = this.store.readExamPdf(exam.id);
    if (kept) return { exam, pdf: kept };

    let pending = this.pdfInFlight.get(exam.id);
    if (!pending) {
      pending = this.downloadPdf(exam).finally(() => this.pdfInFlight.delete(exam.id));
      this.pdfInFlight.set(exam.id, pending);
    }
    return { exam, pdf: await pending };
  }

  /**
   * Text first: with a TEXT bundle that is two requests and no PDF, which is
   * most of an Exam's bytes. The PDF is fetched when there's no text without
   * it, or later by `readPdf`.
   */
  private async download(exam: ExamRef): Promise<ExamContent> {
    try {
      const files = await this.upcommons.listFiles(exam.id);
      const pdfFile = this.pdfOf(files, exam);
      let text = await this.upcommonsText(files, pdfFile.name);
      let textSource: CachedExamContent["text_source"] = "upcommons";
      let pdfSize = pdfFile.sizeBytes;
      if (!text.trim() || pdfSize === undefined) {
        const { bytes: pdf } = await this.upcommons.downloadBitstream(pdfFile.uuid);
        this.store.saveExamPdf(exam.id, pdf);
        pdfSize = pdf.byteLength;
        if (!text.trim()) {
          text = await extractPdfText(pdf);
          textSource = "extracted";
        }
      }
      this.store.saveExamContent(exam.id, { text, textSource, pdfSize });
      return { exam, text, text_source: textSource, pdf_size: pdfSize };
    } catch (err) {
      throw toReadError(err, exam, this.login);
    }
  }

  private async downloadPdf(exam: ExamRef): Promise<Uint8Array> {
    try {
      const pdfFile = this.pdfOf(await this.upcommons.listFiles(exam.id), exam);
      const { bytes } = await this.upcommons.downloadBitstream(pdfFile.uuid);
      this.store.saveExamPdf(exam.id, bytes);
      return bytes;
    } catch (err) {
      throw toReadError(err, exam, this.login);
    }
  }

  private pdfOf(files: ExamFiles, exam: ExamRef): DSpaceBitstream {
    const file = pickPdf(files.get("ORIGINAL") ?? []);
    if (!file) throw new ExamReadError(`UPCommons has no PDF for Exam "${exam.title}". See ${exam.uri}`, "no_pdf");
    return file;
  }

  /** UPCommons' extracted text for the PDF: `<pdf name>.txt` in the TEXT bundle. */
  private async upcommonsText(files: ExamFiles, pdfName: string): Promise<string> {
    const texts = files.get("TEXT") ?? [];
    const file = texts.find((f) => f.name === `${pdfName}.txt`) ?? (texts.length === 1 ? texts[0] : undefined);
    if (!file) return "";
    const { bytes } = await this.upcommons.downloadBitstream(file.uuid);
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** The Exam's PDF among the ORIGINAL files; usually the only one. */
function pickPdf(files: DSpaceBitstream[]): DSpaceBitstream | undefined {
  return files.find((f) => /\.pdf$/i.test(f.name)) ?? files[0];
}

function toReadError(err: unknown, exam: ExamRef, login: LoginAdvice): Error {
  if (err instanceof ExamReadError) return err;
  if (err instanceof UpcommonsError && (err.status === 401 || err.status === 403)) {
    return new ExamReadError(
      `Exam "${exam.title}" is restricted to the UPC community and needs the student's UPCommons session. ` +
        `${login.loginInstruction()} Searching, listing and open-access Exams work without a session. See ${exam.uri}`,
      "needs_session",
    );
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new ExamReadError(`Could not download Exam "${exam.title}" from UPCommons: ${detail}`, "upcommons");
}
