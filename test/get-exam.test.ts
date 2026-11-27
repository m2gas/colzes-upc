import { describe, expect, it } from "vitest";
import {
  OPEN_WITH_TEXT,
  OPEN_WITHOUT_TEXT,
  PDF_ONLY_LINES,
  RESTRICTED,
  UPCOMMONS_TEXT,
  recordedContents,
} from "./fixtures/upcommons/contents.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";
import type { UpcommonsStub } from "./support/upcommons-stub.js";

async function colzesWithEtseibSeed() {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  stub.requests.length = 0; // only count what the server under test does
  const colzes = await startColzes({ stub, seedPath });
  return { stub, colzes, seedPath };
}

/** The PDF bytes the stub serves for an Exam. */
function servedPdf(examId: string): Buffer {
  const original = recordedContents()[examId]!.find((b) => b.name === "ORIGINAL")!;
  return original.files[0]!.body;
}

const contentRequests = (stub: UpcommonsStub) => stub.requests.filter((r) => r.path.startsWith("core/"));

describe("get_exam", () => {
  it("is offered to the agent as a tool", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const { tools } = await colzes.client.listTools();
    const tool = tools.find((t) => t.name === "get_exam");
    expect(tool?.inputSchema.required).toEqual(["exam_id"]);
    expect(tool?.description).toMatch(/PDF/);
  });

  it("returns UPCommons' own text when the Exam has a TEXT bundle, plus the PDF's resource URI", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const exam = await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    expect(exam).toEqual({
      exam_id: OPEN_WITH_TEXT,
      title: "FÍSICA I (Examen final, 1r quadrimestre)",
      upcommons_link: expect.stringMatching(/^https:\/\/hdl\.handle\.net\/2117\/\d+$/),
      text: UPCOMMONS_TEXT,
      text_source: "upcommons",
      pdf_resource_uri: `colzes://exams/${OPEN_WITH_TEXT}/pdf`,
      pdf_size_bytes: servedPdf(OPEN_WITH_TEXT).length,
    });
  });

  it("links the PDF resource in the tool result so the agent can open it", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const result = await colzes.callToolRaw("get_exam", { exam_id: OPEN_WITH_TEXT });
    expect(result.content).toContainEqual({
      type: "resource_link",
      uri: `colzes://exams/${OPEN_WITH_TEXT}/pdf`,
      name: "FÍSICA I (Examen final, 1r quadrimestre).pdf",
      mimeType: "application/pdf",
    });
  });

  it("extracts the text from the PDF itself when UPCommons has no TEXT bundle", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const exam = await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });
    expect(exam.text_source).toBe("extracted");
    expect(exam.text).toBe(PDF_ONLY_LINES.join("\n"));
  });

  it("falls back to its own extraction when UPCommons' TEXT file is empty", async () => {
    const contents = recordedContents();
    const textFile = contents[OPEN_WITH_TEXT]!.find((b) => b.name === "TEXT")!.files[0]!;
    textFile.body = Buffer.from("  \n");
    const stub = await useUpcommonsStub({ contents });
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    const exam = await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    expect(exam.text_source).toBe("extracted");
    expect(exam.text).toBe("PDF text layer, not used when TEXT exists");
  });

  it("downloads an Exam only once: a second read makes no HTTP request", async () => {
    const { stub, colzes } = await colzesWithEtseibSeed();
    const first = await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });
    expect(contentRequests(stub).length).toBeGreaterThan(0);

    const before = stub.requests.length;
    const second = await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });
    expect(stub.requests.length).toBe(before);
    expect(second).toEqual(first);
  });

  it("keeps downloaded Exams on the student's machine across restarts", async () => {
    const { stub, colzes, seedPath } = await colzesWithEtseibSeed();
    const first = await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    await colzes.close();

    // The restart's metadata top-up may call UPCommons; Exam content must not be fetched again.
    const before = contentRequests(stub).length;
    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    expect(await later.callTool("get_exam", { exam_id: OPEN_WITH_TEXT })).toEqual(first);
    const pdf = await later.client.readResource({ uri: first.pdf_resource_uri });
    expect(Buffer.from((pdf.contents[0] as { blob: string }).blob, "base64")).toEqual(servedPdf(OPEN_WITH_TEXT));
    expect(contentRequests(stub).length).toBe(before);
  });

  it("downloads only the PDF and UPCommons' text, not thumbnails", async () => {
    const { stub, colzes } = await colzesWithEtseibSeed();
    await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    const downloads = contentRequests(stub).filter((r) => r.path.endsWith("/content"));
    expect(downloads.map((r) => r.path)).toEqual([
      "core/bitstreams/238126ca-d0ac-446b-86de-df283ac32deb/content",
      "core/bitstreams/c00bf8e5-3b17-4d86-af70-ee017580d4d3/content",
    ]);
  });

  it("fails clearly for a restricted Exam without a session", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const result = await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/restricted to the UPC community/);
  });

  it("explains how to find a valid id when the Exam doesn't exist", async () => {
    const { stub, colzes } = await colzesWithEtseibSeed();
    const result = await colzes.callToolRaw("get_exam", { exam_id: "00000000-0000-4000-8000-000000000000" });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/list_exams/);
    expect(contentRequests(stub)).toEqual([]);
  });

  it("reports an Exam that has no PDF in UPCommons", async () => {
    const contents = recordedContents();
    contents[OPEN_WITH_TEXT] = contents[OPEN_WITH_TEXT]!.filter((b) => b.name !== "ORIGINAL");
    const stub = await useUpcommonsStub({ contents });
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    const result = await colzes.callToolRaw("get_exam", { exam_id: OPEN_WITH_TEXT });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/no PDF/);
  });

  it("stays polite: content downloads are throttled like every other request", async () => {
    const { stub, colzes, seedPath } = await colzesWithEtseibSeed();
    await colzes.close();
    const throttled = await startColzes({ stub, seedPath, client: { minIntervalMs: undefined } });
    await throttled.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });

    const requests = contentRequests(stub);
    expect(requests).toHaveLength(5);
    for (let i = 1; i < requests.length; i++) expect(requests[i]!.at - requests[i - 1]!.at).toBeGreaterThanOrEqual(485);
  });
});

describe("Exam PDFs as MCP resources", () => {
  it("serves the original PDF of a read Exam", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const { pdf_resource_uri } = await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });
    const { contents } = await colzes.client.readResource({ uri: pdf_resource_uri });
    expect(contents).toHaveLength(1);
    const [pdf] = contents as { uri: string; mimeType: string; blob: string }[];
    expect(pdf!.mimeType).toBe("application/pdf");
    expect(Buffer.from(pdf!.blob, "base64")).toEqual(servedPdf(OPEN_WITHOUT_TEXT));
  });

  it("lists the PDFs of Exams already downloaded", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    expect((await colzes.client.listResources()).resources).toEqual([]);
    await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    expect((await colzes.client.listResources()).resources).toEqual([
      {
        uri: `colzes://exams/${OPEN_WITH_TEXT}/pdf`,
        name: "FÍSICA I (Examen final, 1r quadrimestre).pdf",
        title: "FÍSICA I (Examen final, 1r quadrimestre)",
        description: expect.stringMatching(/^Original PDF of this Exam \(UPCommons page: https:\/\/hdl\.handle\.net\//),
        mimeType: "application/pdf",
      },
    ]);
  });

  it("offers a URI template for any Exam's PDF", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const { resourceTemplates } = await colzes.client.listResourceTemplates();
    expect(resourceTemplates).toContainEqual(
      expect.objectContaining({ uriTemplate: "colzes://exams/{exam_id}/pdf", mimeType: "application/pdf" }),
    );
  });

  it("downloads an Exam not yet read when its PDF is requested, once", async () => {
    const { stub, colzes } = await colzesWithEtseibSeed();
    const uri = `colzes://exams/${OPEN_WITH_TEXT}/pdf`;
    const { contents } = await colzes.client.readResource({ uri });
    expect(Buffer.from((contents[0] as { blob: string }).blob, "base64")).toEqual(servedPdf(OPEN_WITH_TEXT));

    const before = stub.requests.length;
    const exam = await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    expect(exam.text).toBe(UPCOMMONS_TEXT);
    expect(stub.requests.length).toBe(before);
  });

  it("rejects a PDF URI for an Exam that doesn't exist", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    await expect(
      colzes.client.readResource({ uri: "colzes://exams/00000000-0000-4000-8000-000000000000/pdf" }),
    ).rejects.toThrow(/No Exam/);
  });
});

describe("get_exam with the other tools", () => {
  it("marks a read Exam as cached in list_exams and counts it in status", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const listedBefore = await colzes.callTool("list_exams", { subject_code: "240016" });
    expect(listedBefore.exams.find((e: { id: string }) => e.id === OPEN_WITH_TEXT)?.cached).toBe(false);

    await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });

    const listed = await colzes.callTool("list_exams", { subject_code: "240016" });
    expect(listed.exams.find((e: { id: string }) => e.id === OPEN_WITH_TEXT)?.cached).toBe(true);
    expect((await colzes.callTool("status", {})).index.exams_cached).toBe(1);
  });
});
