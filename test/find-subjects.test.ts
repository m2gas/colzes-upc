import { describe, expect, it } from "vitest";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

const ETSEIB = "Escola Tècnica Superior d'Enginyeria Industrial de Barcelona";
const GETI_2010 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2010)";
const GETI_2022 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)";

async function colzesWithEtseibSeed() {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  return startColzes({ stub, seedPath });
}

describe("find_subjects", () => {
  it("is offered to the agent as a tool", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { tools } = await colzes.client.listTools();
    const tool = tools.find((t) => t.name === "find_subjects");
    expect(tool?.description).toMatch(/name, acronym or official code/);
    expect(tool?.inputSchema.required).toEqual(["query"]);
  });

  it("finds a Subject by its official code, with Degree Plans, Schools and Exam count", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "240016" });
    expect(subjects).toEqual([
      { code: "240016", name: "FÍSICA I", degree_plans: [GETI_2022], schools: [ETSEIB], exam_count: 8, match: "code" },
    ]);
  });

  it("finds Subjects by part of their name, ignoring case, closest name first", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "física" });
    expect(subjects.map((s: { code: string; name: string }) => `${s.name} - ${s.code}`)).toEqual([
      "FÍSICA I - 240016",
      "FÍSICA II - 240026",
      "FÍSICA DE FLUIDS - 230487",
    ]);
  });

  it("finds Subjects by a multi-word name fragment", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "control no lineal" });
    expect(subjects.map((s: { code: string }) => s.code)).toEqual(["240IAU21", "240AR021"]);
  });

  it("collects every Degree Plan and School a Subject's Exams are tagged with", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "230487" });
    expect(subjects).toEqual([
      {
        code: "230487",
        name: "FÍSICA DE FLUIDS",
        degree_plans: [GETI_2010, "GRAU EN ENGINYERIA FÍSICA (Pla 2011)", "GRAU EN MATEMÀTIQUES (Pla 2009)"],
        schools: [
          ETSEIB,
          "Escola Tècnica Superior d'Enginyeria de Telecomunicació de Barcelona",
          "Universitat Politècnica de Catalunya. Facultat de Matemàtiques i Estadística",
        ],
        exam_count: 6,
        match: "code",
      },
    ]);
  });

  it("returns an empty list when nothing matches", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "astrologia" });
    expect(subjects).toEqual([]);
  });

  it("does not invent a Subject for an Exam that has no course in UPCommons", async () => {
    // One recorded Exam ("Examen Parcial", 1995) has no dc.audience.course at all.
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "examen" });
    expect(subjects).toEqual([]);
  });

  it("rejects an empty query", async () => {
    const colzes = await colzesWithEtseibSeed();
    const result = await colzes.callToolRaw("find_subjects", { query: "  " });
    expect(result.isError).toBe(true);
  });
});
