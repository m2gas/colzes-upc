import { describe, expect, it } from "vitest";
import { recordedExams, SCOPES, type StubExam } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";
import type { UpcommonsStub } from "./support/upcommons-stub.js";

/** Newest dc.date.accessioned among the recorded fixtures (what the seed knows). */
const NEWEST_IN_SEED = "2026-11-16T10:23:48Z";

/**
 * An Exam "published after the seed was built": a recorded FÍSICA I item with a
 * new id, title, accession date and (optionally) another Subject.
 */
function publishedLater(n: number, overrides: { accessioned: string; issued?: string; course?: string }): StubExam {
  const base = recordedExams().find((e) => e.item.metadata["dc.audience.course"]?.[0]?.value === "FÍSICA I - 240016")!;
  const item = structuredClone(base.item);
  const uuid = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const set = (field: string, value: string) => (item.metadata[field] = [{ value, language: null }]);
  Object.assign(item, { uuid, id: uuid, handle: `2117/99999${n}`, name: `New Exam ${n}` });
  set("dc.title", `New Exam ${n} (Examen final)`);
  set("dc.identifier.uri", `https://hdl.handle.net/2117/99999${n}`);
  set("dc.date.accessioned", overrides.accessioned);
  set("dc.date.issued", overrides.issued ?? "2026-11-20");
  if (overrides.course) set("dc.audience.course", overrides.course);
  return { scopes: base.scopes, item };
}

/** First run on a machine: load the seed (the top-up then finds nothing new), then stop. */
async function firstRun(stub: UpcommonsStub) {
  const { seedPath } = await buildSeedFrom(stub);
  const run = await startColzes({ stub, seedPath });
  await run.close();
  return run.dataDir;
}

describe("incremental top-up on start", () => {
  it("adds Exams published in UPCommons since the last run", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = await firstRun(stub);
    stub.addExams([
      publishedLater(1, { accessioned: "2026-11-25T09:00:00Z" }),
      publishedLater(2, { accessioned: "2026-11-26T09:00:00Z", course: "TERMODINÀMICA - 240999" }),
    ]);

    const laterRun = await startColzes({ stub, dataDir });

    expect((await laterRun.callTool("find_subjects", { query: "240016" })).subjects).toMatchObject([
      { code: "240016", exam_count: 9 },
    ]);
    expect((await laterRun.callTool("find_subjects", { query: "termodinàmica" })).subjects).toMatchObject([
      { code: "240999", name: "TERMODINÀMICA", exam_count: 1 },
    ]);
  });

  it("picks up an old Exam that was uploaded late", async () => {
    // Issued in 2012 but only added to UPCommons now: newness is by upload, not issue date.
    const stub = await useUpcommonsStub();
    const dataDir = await firstRun(stub);
    stub.addExams([publishedLater(1, { accessioned: "2026-11-25T09:00:00Z", issued: "2012-01-15", course: "CÀLCUL II - 240022" })]);

    const laterRun = await startColzes({ stub, dataDir });
    expect((await laterRun.callTool("find_subjects", { query: "240022" })).subjects).toMatchObject([{ exam_count: 1 }]);
  });

  it("asks only for Exams newer than its newest one, newest first", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = await firstRun(stub);
    stub.addExams([
      publishedLater(1, { accessioned: "2026-11-25T09:00:00Z" }),
      publishedLater(2, { accessioned: "2026-11-26T09:00:00Z" }),
      publishedLater(3, { accessioned: "2026-11-27T09:00:00Z" }),
      // Missing from the seed but older than its newest Exam: not something a top-up looks for.
      publishedLater(4, { accessioned: "2020-01-01T00:00:00Z", course: "OBLIDADA - 240000" }),
    ]);
    const before = stub.requestsOf("discover").length;

    const laterRun = await startColzes({ stub, dataDir, topUpPageSize: 2 });

    // Newest first, two per page: [new 3, new 2], [new 1, newest known (same
    // timestamp as the watermark, so fetched again)], then an older Exam: stop,
    // instead of walking all 18 pages.
    const requests = stub.requestsOf("discover").slice(before);
    expect(requests.map((r) => [r.query.get("page"), r.query.get("sort"), r.query.get("scope")])).toEqual(
      ["0", "1", "2"].map((page) => [page, "dc.date.accessioned,DESC", SCOPES.ETSEIB]),
    );
    expect((await laterRun.callTool("find_subjects", { query: "240016" })).subjects[0].exam_count).toBe(11);
    // list_exams reads the index only (find_subjects would look the missing Subject up live).
    expect((await laterRun.callToolRaw("list_exams", { subject_code: "240000" })).isError).toBe(true);
  });

  it("tops up within the scope the seed was built from", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub, { scope: { label: "GETI 2022", scopes: [{ id: SCOPES.GETI_2022 }] } });
    const before = stub.requestsOf("discover").length;
    await startColzes({ stub, seedPath });
    expect(stub.requestsOf("discover").slice(before).map((r) => r.query.get("scope"))).toEqual([SCOPES.GETI_2022]);
  });

  it("does not add an Exam twice when it shows up again", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = await firstRun(stub);
    stub.addExams([publishedLater(1, { accessioned: "2026-11-25T09:00:00Z" })]);
    await (await startColzes({ stub, dataDir })).close();

    // Third run: the newest Exam is now that one, and UPCommons returns it again (same timestamp).
    const thirdRun = await startColzes({ stub, dataDir });
    expect((await thirdRun.callTool("find_subjects", { query: "240016" })).subjects[0].exam_count).toBe(9);
    expect((await thirdRun.callTool("status")).index).toMatchObject({ exams_indexed: 33, top_up: { exams_added: 0 } });
  });

  it("stays at about 2 requests per second", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = await firstRun(stub);
    stub.addExams([1, 2, 3, 4].map((n) => publishedLater(n, { accessioned: `2026-11-2${n}T09:00:00Z` })));
    const before = stub.requestsOf("discover").length;

    await startColzes({ stub, dataDir, topUpPageSize: 1, client: { minIntervalMs: undefined } });

    const requests = stub.requestsOf("discover").slice(before);
    expect(requests.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < requests.length; i++) expect(requests[i]!.at - requests[i - 1]!.at).toBeGreaterThanOrEqual(500 - 15);
  });
});

describe("when UPCommons is unreachable", () => {
  it("still starts and serves the index it has", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = await firstRun(stub);
    stub.failNext(10, 503);

    const laterRun = await startColzes({ stub, dataDir, client: { maxRetries: 1 } });

    expect((await laterRun.callTool("find_subjects", { query: "240016" })).subjects).toMatchObject([{ exam_count: 8 }]);
    const { index } = await laterRun.callTool("status");
    expect(index.top_up).toMatchObject({ state: "failed", exams_added: 0 });
    expect(index.top_up.message).toMatch(/Could not check UPCommons.*503/);
    expect(index.exams_indexed).toBe(32);
  });

  it("does not hold up the server while it keeps trying", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    stub.failNext(2, 503);

    // UPCommons errors, then a long backoff: the top-up is still trying when tools are called.
    const colzes = await startColzes({ stub, seedPath, waitForTopUp: false, client: { backoffBaseMs: 2_000, maxRetries: 1 } });

    expect((await colzes.callTool("find_subjects", { query: "240016" })).subjects).toMatchObject([{ exam_count: 8 }]);
    expect((await colzes.callTool("status")).index.top_up).toMatchObject({ state: "running", finished_at: null });
  });

  it("keeps the last successful sync time", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const firstRun = await startColzes({ stub, seedPath });
    const { last_sync_at } = (await firstRun.callTool("status")).index;
    await firstRun.close();
    stub.failNext(10, 500);

    const laterRun = await startColzes({ stub, dataDir: firstRun.dataDir, client: { maxRetries: 0 } });
    const { index } = await laterRun.callTool("status");
    expect(last_sync_at).toEqual(expect.any(String));
    expect(index).toMatchObject({ last_sync_at, top_up: { state: "failed" } });
  });
});
