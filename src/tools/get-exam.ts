import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { ExamReadError } from "../exams/reader.js";
import { structured, type RegisterTool } from "./context.js";
import { KindFields } from "./list-exams.js";

const PDF_MIME = "application/pdf";
const PDF_URI_TEMPLATE = "colzes://exams/{exam_id}/pdf";
const pdfUri = (examId: string) => `colzes://exams/${examId}/pdf`;

/**
 * `get_exam`, plus the Exam PDFs as MCP resources (`colzes://exams/{id}/pdf`).
 * Both read through the same ExamReader, so either one downloads the Exam once.
 */
export const registerGetExam: RegisterTool = (server, { store, reader }) => {

  server.registerTool(
    "get_exam",
    {
      title: "Read an Exam",
      description:
        "Read one Exam's text, by its id (from list_exams or search_exams). The first read downloads the Exam from " +
        "UPCommons and keeps it on this machine; later reads are instant. The text is UPCommons' own extraction when " +
        "available, otherwise Colzes extracts it from the PDF; either way formulas, diagrams and circuits may be lost " +
        "or garbled, so read the PDF resource (pdf_resource_uri) when the layout matters. " +
        "Restricted Exams need the student's UPCommons session (see status); open-access ones never do. " +
        "If the read fails for lack of a session, call the `login` tool (or ask the student to run `npx @m2gas/colzes login`).",
      inputSchema: {
        exam_id: z.string().trim().min(1).describe("The Exam's id, e.g. 8998dcf7-4bbb-4ef7-8545-002647f931ed."),
      },
      outputSchema: {
        exam_id: z.string(),
        title: z.string().describe("The Exam's original title in UPCommons."),
        upcommons_link: z.string().describe("The Exam's page in UPCommons, for the student to open."),
        text: z.string().describe("The Exam's full text. May be empty for scanned PDFs: then read the PDF resource."),
        text_source: z
          .enum(["upcommons", "extracted"])
          .describe("upcommons: UPCommons' own extracted text; extracted: Colzes extracted it from the PDF."),
        ...KindFields,
        pdf_resource_uri: z.string().describe("MCP resource URI of the original PDF (application/pdf)."),
        pdf_size_bytes: z.number().int(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ exam_id }) => {
      try {
        const { exam, text, text_source, pdf_size } = await reader.read(exam_id);
        // Read after the download: a first read has just classified the Exam from its text.
        const kind = store.getExamKind(exam.id)!;
        const result = structured({
          exam_id: exam.id,
          title: exam.title,
          upcommons_link: exam.uri,
          text,
          text_source,
          ...kind,
          pdf_resource_uri: pdfUri(exam.id),
          pdf_size_bytes: pdf_size,
        });
        return {
          ...result,
          content: [
            ...result.content,
            { type: "resource_link" as const, uri: pdfUri(exam.id), name: `${exam.title}.pdf`, mimeType: PDF_MIME },
          ],
        };
      } catch (err) {
        if (!(err instanceof ExamReadError)) throw err;
        return { isError: true, content: [{ type: "text" as const, text: err.message }] };
      }
    },
  );

  server.registerResource(
    "exam_pdf",
    new ResourceTemplate(PDF_URI_TEMPLATE, {
      list: () => ({
        resources: store.listCachedExams().map((exam) => ({
          uri: pdfUri(exam.id),
          name: `${exam.title}.pdf`,
          title: exam.title,
          description: `Original PDF of this Exam (UPCommons page: ${exam.uri}).`,
          mimeType: PDF_MIME,
        })),
      }),
    }),
    {
      title: "Exam PDF",
      description:
        "The original PDF of an Exam, by Exam id. Listing shows only Exams already downloaded; reading any Exam's URI " +
        "downloads it first if needed.",
      mimeType: PDF_MIME,
    },
    async (uri, { exam_id }) => {
      const id = Array.isArray(exam_id) ? exam_id[0] : exam_id;
      try {
        const { pdf } = await reader.readPdf(String(id ?? ""));
        return { contents: [{ uri: uri.href, mimeType: PDF_MIME, blob: Buffer.from(pdf).toString("base64") }] };
      } catch (err) {
        if (!(err instanceof ExamReadError)) throw err;
        const code = err.reason === "not_found" ? ErrorCode.InvalidParams : ErrorCode.InternalError;
        throw new McpError(code, err.message);
      }
    },
  );
};
