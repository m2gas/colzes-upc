import { describe, expect, it } from "vitest";
import { SCOPES } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

const BOTH_GETI_PLANS = {
  label: "GETI",
  scopes: [{ id: SCOPES.GETI_2010 }, { id: SCOPES.GETI_2022 }],
};

describe("seed builder → first run", () => {
  it("counts an Exam once even when it sits in several Degree Plan collections", async () => {
    // CÀLCUL I's only recorded Exam is filed under both GETI 2010 and GETI 2022.
    const stub = await useUpcommonsStub();
    const { seedPath, summary } = await buildSeedFrom(stub, { scope: BOTH_GETI_PLANS });
    const colzes = await startColzes({ stub, seedPath });

    const { subjects } = await colzes.callTool("find_subjects", { query: "240012" });
    expect(subjects).toMatchObject([{ code: "240012", name: "CÀLCUL I", exam_count: 1 }]);
    expect(summary.duplicatesSkipped).toBeGreaterThan(0);
  });

  it("harvests only the configured scope", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub, { scope: { label: "GETI 2022", scopes: [{ id: SCOPES.GETI_2022 }] } });
    const colzes = await startColzes({ stub, seedPath });

    // FÍSICA DE FLUIDS is only tagged with GETI 2010; FÍSICA I only with GETI 2022.
    // (list_exams reads the index only; find_subjects would look the missing Subject up live.)
    expect((await colzes.callToolRaw("list_exams", { subject_code: "230487" })).isError).toBe(true);
    expect((await colzes.callTool("find_subjects", { query: "240016" })).subjects).toHaveLength(1);
    expect(stub.requestsOf("discover").every((r) => r.query.get("scope") === SCOPES.GETI_2022)).toBe(true);
  });

  it("pages through every result UPCommons has", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath, summary } = await buildSeedFrom(stub, { pageSize: 5 });
    expect(stub.requestsOf("discover").map((r) => r.query.get("page"))).toEqual(["0", "1", "2", "3", "4", "5", "6"]);
    const colzes = await startColzes({ stub, seedPath });

    expect(summary.exams).toBe(32);
    // The last page's Exams made it into the index too.
    const counts = await Promise.all(
      ["240016", "230487", "270080", "240EI012"].map(
        async (code) => (await colzes.callTool("find_subjects", { query: code })).subjects[0].exam_count,
      ),
    );
    expect(counts).toEqual([8, 6, 2, 2]);
  });

  it("writes a reviewable SQL text seed that is identical when rebuilt from unchanged data", async () => {
    const stub = await useUpcommonsStub();
    const first = await buildSeedFrom(stub, { pageSize: 7 });
    const second = await buildSeedFrom(stub, { pageSize: 50 });

    expect(first.sql).toBe(second.sql);
    expect(first.sql).toMatch(/^-- Colzes metadata seed/);
    expect(first.sql).toContain("FÍSICA I");
  });

  it("keeps the index in the data directory, so later runs need no seed", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const firstRun = await startColzes({ stub, seedPath });
    await firstRun.close();

    const laterRun = await startColzes({ stub, dataDir: firstRun.dataDir });
    const { subjects } = await laterRun.callTool("find_subjects", { query: "240016" });
    expect(subjects).toMatchObject([{ code: "240016", exam_count: 8 }]);
  });

  it("starts with an empty index when no seed is shipped", async () => {
    const stub = await useUpcommonsStub();
    const colzes = await startColzes({ stub });
    expect((await colzes.callTool("status")).index.exams_indexed).toBe(0);
  });
});
