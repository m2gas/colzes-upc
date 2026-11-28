import { describe, expect, it } from "vitest";
import {
  FISICA_I,
  FISICA_I_OPEN,
  FISICA_I_RESTRICTED,
  OPEN_WITH_TEXT,
  RESTRICTED,
  recordedContents,
  syntheticExamText,
  withContentForEveryExam,
} from "./fixtures/upcommons/contents.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";
import type { StubContents } from "./fixtures/upcommons/contents.js";

const FISICA_I_ALL = [...FISICA_I_OPEN, ...FISICA_I_RESTRICTED];

/** ETSEIB seed where every FÍSICA I Exam has a PDF in UPCommons (only 3 do in the recorded contents). */
async function etseib(options: { contents?: StubContents } = {}) {
  const stub = await useUpcommonsStub({ contents: options.contents ?? withContentForEveryExam(FISICA_I_ALL, FISICA_I_OPEN) });
  const { seedPath } = await buildSeedFrom(stub);
  return { stub, seedPath };
}

type Outcome = { exam_id: string; outcome: string; reason: string | null; message: string | null };
const outcomesById = (result: { exams: Outcome[] }) =>
  Object.fromEntries(result.exams.map((e) => [e.exam_id, [e.outcome, e.reason]]));
const expectAll = (ids: string[], outcome: string, reason: string | null) =>
  Object.fromEntries(ids.map((id) => [id, [outcome, reason]]));

const bearerOf = (r: { headers: Record<string, unknown> }) =>
  String(r.headers.authorization ?? "").match(/^Bearer (\S+)$/)?.[1];

describe("sync_subject", () => {
  it("is offered to the agent as a tool", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });
    const { tools } = await colzes.client.listTools();
    const tool = tools.find((t) => t.name === "sync_subject");
    expect(tool?.inputSchema.required).toEqual(["subject_code"]);
    expect(tool?.description).toMatch(/offline/);
  });

  it("with a session, downloads every Exam of the Subject", async () => {
    const { stub, seedPath } = await etseib();
    const token = stub.issueToken();
    const colzes = await startColzes({ stub, seedPath, sessionToken: token });

    const result = await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    expect(result).toMatchObject({
      subject: { code: FISICA_I, name: "FÍSICA I" },
      downloaded: 8,
      skipped: 0,
      failed: 0,
      skipped_needing_login: 0,
      login_message: null,
    });
    expect(outcomesById(result)).toEqual(expectAll(FISICA_I_ALL, "downloaded", null));

    const listed = await colzes.callTool("list_exams", { subject_code: FISICA_I });
    expect(listed.exams.every((e: { cached: boolean }) => e.cached)).toBe(true);
    expect((await colzes.callTool("get_exam", { exam_id: RESTRICTED })).text).toBe("Restricted Exam text");
  });

  it("without a session, downloads open-access Exams and reports restricted ones as needing `colzes login`", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });

    const result = await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    expect(result).toMatchObject({ downloaded: 3, skipped: 5, failed: 0, skipped_needing_login: 5 });
    expect(outcomesById(result)).toEqual({
      ...expectAll(FISICA_I_OPEN, "downloaded", null),
      ...expectAll(FISICA_I_RESTRICTED, "skipped", "needs_login"),
    });
    expect(result.login_message).toMatch(/not logged in/i);
    expect(result.login_message).toMatch(/colzes login/);

    // Restricted Exams were skipped up front: nothing of theirs was requested, and no download was refused.
    expect(stub.requestsOf("content").filter((r) => r.status === 401)).toEqual([]);
    expect(stub.requestsOf("content").map(bearerOf).filter(Boolean)).toEqual([]);
  });

  it("skips Exams already downloaded, fetching nothing for them", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    const before = stub.requestsOf("content").length;

    const first = await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    expect(first).toMatchObject({ downloaded: 7, skipped: 1, failed: 0 });
    expect(outcomesById(first)[OPEN_WITH_TEXT]).toEqual(["skipped", "already_cached"]);
    // 7 Exams with one PDF and no TEXT bundle (3 requests each), RESTRICTED with a TEXT bundle (5).
    expect(stub.requestsOf("content").length - before).toBe(6 * 3 + 5);

    const afterFirst = stub.requestsOf("content").length;
    const second = await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    expect(second).toMatchObject({ downloaded: 0, skipped: 8, failed: 0, skipped_needing_login: 0 });
    expect(outcomesById(second)).toEqual(expectAll(FISICA_I_ALL, "skipped", "already_cached"));
    expect(stub.requestsOf("content")).toHaveLength(afterFirst);
  });

  it("keeps synced Exams across restarts", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });
    await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    await colzes.close();

    const before = stub.requestsOf("content").length;
    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    const result = await later.callTool("sync_subject", { subject_code: FISICA_I });
    expect(result).toMatchObject({ downloaded: 0, skipped: 8, skipped_needing_login: 5 });
    expect(stub.requestsOf("content")).toHaveLength(before);
  });

  it("makes synced text searchable with search_exams", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    expect((await colzes.callTool("search_exams", { query: "dinàmica" })).total_matches).toBe(0);

    await colzes.callTool("sync_subject", { subject_code: FISICA_I });

    const found = await colzes.callTool("search_exams", { query: "dinamica", subject_code: FISICA_I });
    // The Exams given synthetic PDFs: their text mentions "dinàmica"; the recorded ones' doesn't.
    const synthetic = FISICA_I_ALL.filter((id) => !(id in recordedContents()));
    expect(found.exams.map((e: { id: string }) => e.id).sort()).toEqual(synthetic.sort());
    expect(found.exams[0].matched_in).toEqual(["text"]);
    expect(syntheticExamText(synthetic[0]!)).toMatch(/dinàmica/);
    expect((await colzes.callTool("status")).index.exams_cached).toBe(8);
  });

  it("reports Exams that can't be downloaded as failed, with the reason, and carries on", async () => {
    const contents = withContentForEveryExam(FISICA_I_ALL, FISICA_I_OPEN);
    const noPdf = FISICA_I_OPEN[2]!;
    contents[noPdf] = [];
    const { stub, seedPath } = await etseib({ contents });
    const colzes = await startColzes({ stub, seedPath });

    const result = await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    expect(result).toMatchObject({ downloaded: 2, skipped: 5, failed: 1 });
    const failure = result.exams.find((e: Outcome) => e.exam_id === noPdf);
    expect(failure).toMatchObject({ outcome: "failed", reason: "no_pdf", message: expect.stringMatching(/no PDF/) });
  });

  it("reports a UPCommons error as a failure and syncs the remaining Exams", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, client: { maxRetries: 0 } });
    stub.failNext(1, 500);

    const result = await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    expect(result).toMatchObject({ downloaded: 2, failed: 1 });
    expect(result.exams.find((e: Outcome) => e.outcome === "failed")).toMatchObject({
      reason: "upcommons",
      message: expect.stringMatching(/Could not download/),
    });
  });

  it("treats a session UPCommons stops accepting mid-sync as needing login, not as failures", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    stub.revokeSessions(); // e.g. the student logged out in the browser

    const result = await colzes.callTool("sync_subject", { subject_code: FISICA_I });
    expect(result).toMatchObject({ downloaded: 3, failed: 0, skipped_needing_login: 5 });
    expect(outcomesById(result)).toEqual({
      ...expectAll(FISICA_I_OPEN, "downloaded", null),
      ...expectAll(FISICA_I_RESTRICTED, "skipped", "needs_login"),
    });
    expect(result.login_message).toMatch(/colzes login/);
    // Only the first restricted Exam was tried; once rejected, the rest were skipped without asking.
    expect(stub.requestsOf("content").filter((r) => r.status === 401).length).toBeLessThanOrEqual(2);
  });

  it("reports progress to agents that ask for it", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });
    const progress: { progress: number; total?: number }[] = [];

    await colzes.client.callTool({ name: "sync_subject", arguments: { subject_code: FISICA_I } }, undefined, {
      onprogress: (p) => void progress.push({ progress: p.progress, total: p.total }),
    });
    expect(progress.at(-1)).toEqual({ progress: 8, total: 8 });
    expect(progress.map((p) => p.progress)).toEqual([...progress.map((p) => p.progress)].sort((a, b) => a - b));
  });

  it("explains how to find the code when the Subject doesn't exist", async () => {
    const { stub, seedPath } = await etseib();
    const colzes = await startColzes({ stub, seedPath });
    const result = await colzes.callToolRaw("sync_subject", { subject_code: "999999" });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/find_subjects/);
    expect(stub.requestsOf("content")).toEqual([]);
  });

  it(
    "stays polite: downloads one request at a time, throttled like every other request",
    async () => {
      const { stub, seedPath } = await etseib();
      const colzes = await startColzes({ stub, seedPath, client: { minIntervalMs: undefined } });
      await colzes.callTool("sync_subject", { subject_code: FISICA_I });

      // 3 open Exams: OPEN_WITH_TEXT (5 requests), two with one PDF and no TEXT (3 each).
      const requests = stub.requestsOf("content");
      expect(requests).toHaveLength(11);
      for (let i = 1; i < requests.length; i++) expect(requests[i]!.at - requests[i - 1]!.at).toBeGreaterThanOrEqual(485);
    },
    30_000,
  );
});
