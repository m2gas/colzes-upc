import type { CachedExamContent, ExamRef, Store } from "../store/store.js";
import { UpcommonsError, type UpcommonsClient } from "../upcommons/client.js";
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

  /** The Exam's PDF, downloading and caching it on first read. */
  async readPdf(examId: string): Promise<{ exam: ExamRef; pdf: Uint8Array }> {
    const { exam } = await this.read(examId);
    const pdf = this.store.readExamPdf(exam.id) ?? (await this.redownload(exam));
    return { exam, pdf };
  }

  private async redownload(exam: ExamRef): Promise<Uint8Array> {
    // The text row exists but the file was deleted by hand: fetch it again.
    await this.download(exam);
    const pdf = this.store.readExamPdf(exam.id);
    if (!pdf) throw new ExamReadError(`Could not store the PDF of Exam "${exam.title}".`, "upcommons");
    return pdf;
  }

  private async download(exam: ExamRef): Promise<ExamContent> {
    try {
      const bundles = await this.upcommons.listBundles(exam.id);
      const original = bundles.find((b) => b.name === "ORIGINAL");
      const pdfFile = original ? pickPdf(await this.upcommons.listBitstreams(original.uuid)) : undefined;
      if (!pdfFile) {
        throw new ExamReadError(`UPCommons has no PDF for Exam "${exam.title}". See ${exam.uri}`, "no_pdf");
      }
      const { bytes: pdf } = await this.upcommons.downloadBitstream(pdfFile.uuid);

      const textBundle = bundles.find((b) => b.name === "TEXT");
      let text = textBundle ? await this.upcommonsText(textBundle.uuid, pdfFile.name) : "";
      let textSource: CachedExamContent["text_source"] = "upcommons";
      if (!text.trim()) {
        text = await extractPdfText(pdf);
        textSource = "extracted";
      }

      this.store.saveExamContent(exam.id, { pdf, text, textSource });
      return { exam, text, text_source: textSource, pdf_size: pdf.byteLength };
    } catch (err) {
      throw toReadError(err, exam, this.login);
    }
  }

  /** UPCommons' extracted text for the PDF: `<pdf name>.txt` in the TEXT bundle. */
  private async upcommonsText(bundleId: string, pdfName: string): Promise<string> {
    const files = await this.upcommons.listBitstreams(bundleId);
    const file = files.find((f) => f.name === `${pdfName}.txt`) ?? (files.length === 1 ? files[0] : undefined);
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
