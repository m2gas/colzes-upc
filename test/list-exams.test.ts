import { describe, expect, it } from "vitest";
import { recordedExams, titleVariantExams } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

interface Exam {
  id: string;
  title: string;
  year: number | null;
  kind: string;
  sequence: number | null;
  includes_solutions: boolean;
  languages: string[];
  access: string;
  url: string;
  cached: boolean;
}

/** Every recorded fixture, including the extra title variants. */
const allRecorded = () => [...recordedExams(), ...titleVariantExams()];

async function colzesWithAllRecordedTitles() {
  const stub = await useUpcommonsStub({ exams: allRecorded() });
  const { seedPath } = await buildSeedFrom(stub);
  return startColzes({ stub, seedPath });
}

async function listExams(colzes: Awaited<ReturnType<typeof startColzes>>, args: Record<string, unknown>) {
  return colzes.callTool<{ subject: { code: string; name: string }; exams: Exam[]; kind_counts: Record<string, number> }>(
    "list_exams",
    args,
  );
}

/** Subject codes as UPCommons tags them ("NAME - CODE"), straight from the recorded fixtures. */
function recordedSubjectCodes(): string[] {
  const codes = allRecorded().flatMap(({ item }) => {
    const course = item.metadata["dc.audience.course"]?.[0]?.value;
    return course ? [course.slice(course.lastIndexOf(" - ") + 3)] : [];
  });
  return [...new Set(codes)];
}

describe("list_exams", () => {
  it("is offered to the agent with the real share of unknown kinds, where kinds come from, and how to improve them", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const { tools } = await colzes.client.listTools();
    const tool = tools.find((t) => t.name === "list_exams");
    expect(tool?.description).toMatch(/about half of all Exams \(54%; 77% at ETSEIB\) have kind 'unknown'/);
    expect(tool?.description).toMatch(/kind_source/);
    expect(tool?.description).toMatch(/sync_subject/);
    expect(tool?.inputSchema.required).toEqual(["subject_code"]);
  });

  it("lists every Exam of a Subject, newest first, with original title, parsed fields, access and link", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const { subject, exams } = await listExams(colzes, { subject_code: "240016" });

    expect(subject).toEqual({ code: "240016", name: "FÍSICA I" });
    expect(exams.map((e) => e.year)).toEqual([2025, 2025, 2025, 2024, 2024, 2024, 2024, 2024]);
    expect(exams[0]).toEqual({
      id: "784c5894-2e24-4bf1-b9ca-5f056651062b",
      title: "FÍSICA I (Examen final, 2n quadrimestre)",
      year: 2025,
      kind: "final",
      sequence: null,
      includes_solutions: false,
      languages: ["cat"],
      access: "open",
      url: "https://hdl.handle.net/2117/433620",
      cached: false,
      kind_source: "title",
    });
    expect(exams.filter((e) => e.access === "open")).toHaveLength(3);
  });

  it("parses kind, number and solutions from every recorded real title, never dropping an Exam", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const listed: Exam[] = [];
    for (const code of recordedSubjectCodes()) listed.push(...(await listExams(colzes, { subject_code: code })).exams);

    // Every recorded Exam that has a Subject is listed, parseable title or not.
    const withSubject = allRecorded().filter(({ item }) => item.metadata["dc.audience.course"]?.length);
    expect(listed.map((e) => e.id).sort()).toEqual(withSubject.map(({ item }) => item.uuid).sort());

    const parsed = Object.fromEntries(
      listed.map((e) => [e.title, [e.kind, e.sequence, e.includes_solutions].filter((x) => x !== null && x !== false).join(" ")]),
    );
    expect(parsed).toEqual({
      // No kind named: the Subject name's "CONTROL" must not make these Quizzes.
      "SISTEMES DE CONTROL NO LINEALS (Examen 2n quadrimestre)": "unknown",
      "CONTROL NO LINEAL, ÒPTIM I PREDICTIU (Examen 2n quadrimestre)": "unknown",
      "SISTEMES DE CONTROL LINEAL MULTIVARIABLE (Examen 1r quadrimestre)": "unknown",
      "CONTROL DIGITAL (Examen, 1er quadrimestre)": "unknown",
      "TERMODINÀMICA (5è quadrimestre)": "unknown",
      "ELECTROTÈCNIA (5è quadrimestre)": "unknown",
      "FÍSICA FONAMENTAL I (Examen de pràctiques de laboratori)": "unknown",
      // Bundles of several Exams.
      "OPTIMITZACIÓ I SIMULACIÓ (Recull d'exàmens 2007-2013)": "unknown",
      "Àlgebra lineal (1r quadrimestre)  Recull d'exàmens (1995-2004)": "unknown",

      "FÍSICA FONAMENTAL I (Examen final 1r quadrimestre)": "final",
      "FÍSICA FONAMENTAL I (Examen final 2n quadrimestre)": "final",
      "FÍSICA I (Examen final, 1r quadrimestre)": "final",
      "FÍSICA I (Examen final, 2n quadrimestre)": "final",
      "Examen final": "final",
      "Examen final del quadrimestre de primavera, curs 2019-2020: enunciat i solucions genèriques": "final true",

      // "2n quadrimestre" is the plan semester, not the Partial's number.
      "FÍSICA FONAMENTAL I (Examen parcial 2n quadrimestre)": "partial",
      "FÍSICA FONAMENTAL I (Examen parcial 2on quadrimestre)": "partial",
      "FÍSICA FONAMENTAL II (Examen parcial 2n quadrimestre)": "partial",
      "ELECTROTÈCNIA (Examen parcial 2n quadrimestre)": "partial",
      "ÀLGEBRA LINEAL (Examen parcial 2n quadrimestre)": "partial",
      "MATERIALS (Examen parcial 2n quadrimestre)": "partial",
      "CÀLCUL I (Examen parcial 1r quadrimestre)": "partial",
      "ESTADÍSTICA (Exàmen parcial 2n quadrimestre)": "partial",
      "Examen Parcial": "partial",
      "ELECTRÒNICA (Examen parcial 1 2n quadrimestre)": "partial 1",
      "Examen Parcial 1": "partial 1",
      "Examen Parcial 2": "partial 2",
      "Examen Parcial - 2": "partial 2",
      "3r Parcial": "partial 3",
      "3r Parcial 1": "partial 3",

      "TECNOLOGIA DE MÀQUINES (Examen de reavaluació)": "resit",
      "ELECTROMAGNETISME (Examen de reavaluació)": "resit",
      "ELECTROMAGNETISME (Examen reavaluació 2017-2018)": "resit",
      "TERMOTÈCNIA (Examen reavaluació)": "resit",
      "ENGINYERIA DEL MEDI AMBIENT (Examen Reava 2n quadrimestre)": "resit",
      "MÈTODES NUMÈRICS (Examen Reava quadrimestre)": "resit",
      "CALCULUS II (Examen de reavalució quadrimestre)": "resit",
      "Examen final de reavaluació, curs 2019-2020: enunciat i solucions genèriques": "resit true",

      "1er Control": "quiz 1",
      "Examen 1er Control": "quiz 1",
      "Solucions Segon Control AS – Grup 10": "quiz 2 true",
      "Solucions Tercer Control AS – Grup 10": "quiz 3 true",
      "Examen  Quiz 1": "quiz 1",
      "Examen Quiz 2": "quiz 2",
      "Quiz2- Statistical Model Building": "quiz 2",
      "MÈTODES NUMÈRICS (Examen parcial_Quiz 2n quadrimestre)": "quiz",
    });
  });

  it("filters by kind and says how many Exams of each kind there are, unknown included", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const { exams, kind_counts } = await listExams(colzes, { subject_code: "240016", kind: "final" });

    expect(exams).toHaveLength(5);
    expect(exams.every((e) => e.kind === "final")).toBe(true);
    expect(kind_counts).toEqual({ final: 5, partial: 2, resit: 0, quiz: 0, unknown: 1 });
  });

  it("filters by year range, inclusive", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const all = await listExams(colzes, { subject_code: "240072" });
    expect(all.exams.map((e) => e.year)).toEqual([2019, 2017, 2014]);

    const middle = await listExams(colzes, { subject_code: "240072", year_from: 2015, year_to: 2017 });
    expect(middle.exams.map((e) => e.year)).toEqual([2017]);
    expect(middle.kind_counts.partial).toBe(1);

    const recent = await listExams(colzes, { subject_code: "240016", year_from: 2025 });
    expect(recent.exams.map((e) => e.title)).toEqual([
      "FÍSICA I (Examen final, 2n quadrimestre)",
      "FÍSICA I (Examen final, 1r quadrimestre)",
      "FÍSICA I (Examen final, 1r quadrimestre)",
    ]);
  });

  it("filters by language, matching Exams tagged with several languages", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const spanish = await listExams(colzes, { subject_code: "240042", language: "spa" });
    expect(spanish.exams.map((e) => e.languages)).toEqual([["cat", "spa"]]);
    expect((await listExams(colzes, { subject_code: "240042", language: "es" })).exams).toHaveLength(1);
    expect((await listExams(colzes, { subject_code: "240042", language: "eng" })).exams).toEqual([]);
    expect((await listExams(colzes, { subject_code: "240016", language: "cat" })).exams).toHaveLength(8);
  });

  it("keeps Exams without an issue date, listed last with a null year", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const { exams } = await listExams(colzes, { subject_code: "240162" });
    expect(exams).toMatchObject([{ title: "OPTIMITZACIÓ I SIMULACIÓ (Recull d'exàmens 2007-2013)", year: null, kind: "unknown" }]);
    // A year filter cannot place it, so it drops out.
    expect((await listExams(colzes, { subject_code: "240162", year_from: 2000 })).exams).toEqual([]);
  });

  it("tells the agent to use find_subjects when the Subject code is unknown", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const result = await colzes.callToolRaw("list_exams", { subject_code: "999999" });
    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/find_subjects/);
  });

  it("rejects an unknown kind", async () => {
    const colzes = await colzesWithAllRecordedTitles();
    const result = await colzes.callToolRaw("list_exams", { subject_code: "240016", kind: "midterm" });
    expect(result.isError).toBe(true);
  });
});
