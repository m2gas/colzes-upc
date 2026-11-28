import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { StubExam } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

const ETSEIB = "Escola Tècnica Superior d'Enginyeria Industrial de Barcelona";
const GETI_2010 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2010)";
const GETI_2022 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)";
const EI_1994 = "ENGINYERIA INDUSTRIAL (Pla 1994)";

/** Real ELECTROTÈCNIA Exams filed under older codes (240053, 23702); see fixtures README. */
function electrotecniaOlderPlans(): StubExam[] {
  return JSON.parse(readFileSync(new URL("./fixtures/upcommons/electrotecnia-older-plans.json", import.meta.url), "utf8"));
}

async function colzesWithEtseibSeed({ olderElectrotecnia = false } = {}) {
  const stub = await useUpcommonsStub();
  if (olderElectrotecnia) stub.addExams(electrotecniaOlderPlans());
  const { seedPath } = await buildSeedFrom(stub);
  return startColzes({ stub, seedPath });
}

type Subject = { code: string; name: string; degree_plans: string[]; schools: string[]; exam_count: number };
const labels = (subjects: Subject[]) => subjects.map((s) => `${s.name} - ${s.code}`);

describe("find_subjects: matching the way students write", () => {
  it("ignores accents and case", async () => {
    // FÍSICA II isn't "fisica i" (numerals match whole; see find-subjects-ranking.test.ts).
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "fisica i" });
    expect(labels(subjects)).toEqual(["FÍSICA I - 240016"]);
  });

  it("matches accented queries against names typed the other way round", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "ALGEBRA LINEAL" });
    expect(labels(subjects)).toEqual(["ÀLGEBRA LINEAL - 240011"]);
  });

  it("finds a Subject by the acronym of its name, skipping Catalan stopwords", async () => {
    // "ANÀLISI DE DADES I EXPLOTACIÓ DE LA INFORMACIÓ" → ADEI
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "ADEI" });
    expect(labels(subjects)).toEqual(["ANÀLISI DE DADES I EXPLOTACIÓ DE LA INFORMACIÓ - 270100"]);
  });

  it("accepts acronyms in lower case or with dots", async () => {
    const colzes = await colzesWithEtseibSeed();
    const lower = await colzes.callTool("find_subjects", { query: "scnl" });
    const dotted = await colzes.callTool("find_subjects", { query: "S.C.N.L." });
    expect(labels(lower.subjects)).toEqual(["SISTEMES DE CONTROL NO LINEALS - 240AR021"]);
    expect(dotted.subjects).toEqual(lower.subjects);
  });

  it("lists acronym matches before Subjects that merely contain the query in their name", async () => {
    // "MN" is the acronym of MÈTODES NUMÈRICS; no other name contains "mn".
    // "TM" is TECNOLOGIA DE MÀQUINES; no name contains "tm" either.
    const colzes = await colzesWithEtseibSeed();
    expect(labels((await colzes.callTool("find_subjects", { query: "mn" })).subjects)).toEqual(["MÈTODES NUMÈRICS - 240032"]);
    expect(labels((await colzes.callTool("find_subjects", { query: "TM" })).subjects)).toEqual(["TECNOLOGIA DE MÀQUINES - 240EI012"]);
  });

  it("returns same-name Subjects under different codes separately, each with its own Degree Plans", async () => {
    const colzes = await colzesWithEtseibSeed({ olderElectrotecnia: true });
    const { subjects } = await colzes.callTool("find_subjects", { query: "electrotecnia" });
    expect(subjects).toEqual([
      {
        code: "23702",
        name: "ELECTROTÈCNIA",
        degree_plans: [
          EI_1994,
          "MÀSTER UNIVERSITARI EN ENGINYERIA EN ENERGIA (Pla 2007)",
          "MÀSTER UNIVERSITARI EN ENGINYERIA EN ENERGIA (Pla 2009)",
        ],
        schools: [ETSEIB, "Escola d'Enginyeria de Barcelona Est"],
        exam_count: 1,
        match: "name",
      },
      {
        code: "240053",
        name: "ELECTROTÈCNIA",
        degree_plans: ["GRAU EN ENGINYERIA DE MATERIALS (Pla 2010)", GETI_2010, "GRAU EN MATEMÀTIQUES (Pla 2009)"],
        schools: [ETSEIB, "Universitat Politècnica de Catalunya. Facultat de Matemàtiques i Estadística"],
        exam_count: 1,
        match: "name",
      },
      {
        code: "240761",
        name: "ELECTROTÈCNIA",
        degree_plans: ["GRAU EN TECNOLOGIES INDUSTRIALS I ANÀLISI ECONÒMICA (Pla 2018)"],
        schools: [ETSEIB],
        exam_count: 1,
        match: "name",
      },
    ]);
  });
});

describe("find_subjects: school and degree_plan filters", () => {
  it("narrows same-name Subjects to the student's Degree Plan", async () => {
    const colzes = await colzesWithEtseibSeed({ olderElectrotecnia: true });
    const geti = await colzes.callTool("find_subjects", { query: "electrotècnia", degree_plan: GETI_2010 });
    const old = await colzes.callTool("find_subjects", { query: "electrotècnia", degree_plan: EI_1994 });
    expect(labels(geti.subjects)).toEqual(["ELECTROTÈCNIA - 240053"]);
    expect(labels(old.subjects)).toEqual(["ELECTROTÈCNIA - 23702"]);
  });

  it("keeps a filtered Subject's full Degree Plans, Schools and Exam count", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "230487", degree_plan: GETI_2010 });
    expect(subjects).toMatchObject([{ code: "230487", degree_plans: expect.arrayContaining([GETI_2010]), exam_count: 6 }]);
    expect(subjects[0].degree_plans).toHaveLength(3);
  });

  it("matches a Degree Plan by part of its name, ignoring accents", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "fisica", degree_plan: "tecnologies industrials (pla 2022)" });
    expect(labels(subjects)).toEqual(["FÍSICA I - 240016", "FÍSICA II - 240026"]);
  });

  it("matches a Degree Plan by its acronym, across plan versions", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { subjects } = await colzes.callTool("find_subjects", { query: "fisica", degree_plan: "GETI" });
    expect(labels(subjects)).toEqual(["FÍSICA I - 240016", "FÍSICA II - 240026", "FÍSICA DE FLUIDS - 230487"]);
  });

  it("filters by School acronym or name", async () => {
    // ANÀLISI DE DADES I EXPLOTACIÓ DE LA INFORMACIÓ is tagged only with the Camins school.
    const colzes = await colzesWithEtseibSeed();
    const any = await colzes.callTool("find_subjects", { query: "dades" });
    const etseib = await colzes.callTool("find_subjects", { query: "dades", school: "ETSEIB" });
    const camins = await colzes.callTool("find_subjects", { query: "dades", school: "camins" });
    const etseccpb = await colzes.callTool("find_subjects", { query: "dades", school: "ETSECCPB" });
    expect(labels(any.subjects)).toEqual(["ANÀLISI DE DADES I EXPLOTACIÓ DE LA INFORMACIÓ - 270100"]);
    expect(etseib.subjects).toEqual([]);
    expect(camins.subjects).toEqual(any.subjects);
    expect(etseccpb.subjects).toEqual(any.subjects);
  });

  it("combines both filters", async () => {
    const colzes = await colzesWithEtseibSeed({ olderElectrotecnia: true });
    const hit = await colzes.callTool("find_subjects", { query: "electrotecnia", school: "barcelona est", degree_plan: "pla 1994" });
    const miss = await colzes.callTool("find_subjects", { query: "electrotecnia", school: "barcelona est", degree_plan: GETI_2010 });
    expect(labels(hit.subjects)).toEqual(["ELECTROTÈCNIA - 23702"]);
    expect(miss.subjects).toEqual([]);
  });
});

describe("list_degree_plans", () => {
  it("is offered to the agent as a tool with an optional school", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { tools } = await colzes.client.listTools();
    const tool = tools.find((t) => t.name === "list_degree_plans");
    expect(tool?.description).toMatch(/Degree Plan/);
    expect(tool?.inputSchema.required ?? []).toEqual([]);
  });

  it("lists every Degree Plan with its Exam count, each Exam counted once", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { degree_plans } = await colzes.callTool("list_degree_plans");
    expect(degree_plans).toEqual([
      { name: "GRAU EN ENGINYERIA CIVIL (Pla 2010)", exam_count: 3 },
      { name: "GRAU EN ENGINYERIA DE MATERIALS (Pla 2010)", exam_count: 6 },
      { name: "GRAU EN ENGINYERIA EN TECNOLOGIES AEROESPACIALS (Pla 2010)", exam_count: 3 },
      { name: GETI_2010, exam_count: 16 },
      { name: GETI_2022, exam_count: 13 },
      { name: "GRAU EN ENGINYERIA FÍSICA (Pla 2011)", exam_count: 6 },
      { name: "GRAU EN ENGINYERIA INFORMÀTICA (Pla 2010)", exam_count: 3 },
      { name: "GRAU EN ENGINYERIA QUÍMICA (Pla 2010)", exam_count: 6 },
      { name: "GRAU EN MATEMÀTIQUES (Pla 2009)", exam_count: 9 },
      { name: "GRAU EN TECNOLOGIES INDUSTRIALS I ANÀLISI ECONÒMICA (Pla 2018)", exam_count: 1 },
      { name: "MÀSTER UNIVERSITARI EN AUTOMÀTICA I ROBÒTICA (Pla 2012)", exam_count: 2 },
      { name: "MÀSTER UNIVERSITARI EN ENGINYERIA INDUSTRIAL (Pla 2014)", exam_count: 3 },
    ]);
  });

  it("lets the agent map \"GETI 2022\" to the exact Degree Plan name", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { degree_plans } = await colzes.callTool("list_degree_plans");
    const names: string[] = degree_plans.map((p: { name: string }) => p.name);
    expect(names.filter((n) => n.includes("TECNOLOGIES INDUSTRIALS") && n.includes("2022"))).toEqual([GETI_2022]);
  });

  it("counts only Exams tagged with the given School", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { degree_plans } = await colzes.callTool("list_degree_plans", { school: "Camins" });
    expect(degree_plans).toEqual([
      { name: "GRAU EN ENGINYERIA CIVIL (Pla 2010)", exam_count: 3 },
      { name: "GRAU EN ENGINYERIA EN TECNOLOGIES AEROESPACIALS (Pla 2010)", exam_count: 3 },
      { name: GETI_2010, exam_count: 3 },
      { name: "GRAU EN ENGINYERIA INFORMÀTICA (Pla 2010)", exam_count: 3 },
      { name: "GRAU EN MATEMÀTIQUES (Pla 2009)", exam_count: 3 },
    ]);
  });

  it("returns an empty list for an unknown School", async () => {
    const colzes = await colzesWithEtseibSeed();
    const { degree_plans } = await colzes.callTool("list_degree_plans", { school: "Hogwarts" });
    expect(degree_plans).toEqual([]);
  });
});
