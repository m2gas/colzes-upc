import { describe, expect, it } from "vitest";
import type { HarvestScope } from "../src/config.js";
import { withExamTexts } from "./fixtures/upcommons/contents.js";
import { recordedExams, recuperacioExams, SCOPES } from "./fixtures/upcommons/index.js";
import {
  buildSeedFrom,
  reparseSeedFile,
  simulateSeedFromOlderTitleParser,
  simulateTextKindsFromOlderHeaderParser,
  startColzes,
  useUpcommonsStub,
  type ColzesTestClient,
} from "./support/harness.js";
import type { UpcommonsStub } from "./support/upcommons-stub.js";

const ALL_SCHOOLS: HarvestScope = { label: "UPC (all Schools)", scopes: [{ id: SCOPES.EXAMS }] };

// Real Exams from recuperacio-titles.json.
/** "Examen Recuperació", ALGORÍSMIA I PROGRAMACIÓ 1 - 270204 (FIB). */
const FIB_RECUPERACIO = "09164797-a883-4800-baa0-aea206a0fdb7";
/** "MECÀNICA DE FLUIDS (Examen de recuperació tema 4 2n quadrimestre)", 240061. */
const TEMA_4 = "27e78f75-6716-4551-b328-9432b764ebf7";
/** "MECÀNICA DE FLUIDS (Examen de recuperació temes 1,2 i 3 1r quadrimestre)", 240061. */
const TEMES_1_2_3 = "f72c1325-6efe-4a96-9fa4-6c1a612763b4";
/** "Examen de Recuperació de Laboratori", ALGORÍSMIA I PROGRAMACIÓ 2 - 270208. */
const LABORATORI = "72d2d235-a183-4481-87bc-75ea25ffcfdf";
/** "Recuperación 2", EXPRESSIÓ GRÀFICA - 14540. */
const RECUPERACION_2 = "4557d06f-3ab2-4e1b-a756-c77e4a6d512f";
/** "RECUPERACIÓ DE LA INFORMACIÓ (Examen 1r quadrimestre)": the Subject's name, not a retake. */
const RI_1R_QUADRIMESTRE = "7046ff0c-e825-414f-9364-2bd04f65f074";

/** Synthetic headers for Exams whose titles name no kind. Lines must be Latin-1. */
const HEADERS: Record<string, string[]> = {
  [FIB_RECUPERACIO]: ["ALGORÍSMIA I PROGRAMACIÓ 1", "Examen de recuperació", "Exercici 1. Escriviu la funció."],
  [RECUPERACION_2]: ["EXPRESSIÓ GRÀFICA", "Examen final de recuperació, 4 de juliol de 2019", "Problema 1. Dibuixeu la vista final."],
  // A qualified retake: it keeps the Partial's kind and number.
  [TEMA_4]: ["MECÀNICA DE FLUIDS", "Examen de recuperació del 2n parcial", "Problema 1. Un volum de control rep un cabal."],
  // A retake of topics, or of the lab: no kind, and the header's "Examen final" doesn't make it a Final.
  [TEMES_1_2_3]: ["MECÀNICA DE FLUIDS", "Examen de recuperació - temes 1, 2 i 3", "Problema 1."],
  [LABORATORI]: ["Examen final", "Recuperació de laboratori", "Exercici 1. Implementeu la funció."],
  // "Recuperació de la Informació" is the Subject's name.
  [RI_1R_QUADRIMESTRE]: ["RECUPERACIÓ DE LA INFORMACIÓ", "Examen 1r quadrimestre, curs 2023-2024", "Problema 1."],
};

interface ListedExam {
  id: string;
  title: string;
  kind: string;
  sequence: number | null;
  kind_source: string;
  cached: boolean;
}

/** Subject codes as UPCommons tags them ("NAME - CODE"). */
function subjectCodes(): string[] {
  const codes = recuperacioExams().map(({ item }) => {
    const course = item.metadata["dc.audience.course"]![0]!.value;
    return course.slice(course.lastIndexOf(" - ") + 3);
  });
  return [...new Set(codes)];
}

async function allListed(colzes: ColzesTestClient): Promise<ListedExam[]> {
  const listed: ListedExam[] = [];
  for (const subject_code of subjectCodes()) {
    listed.push(...(await colzes.callTool<{ exams: ListedExam[] }>("list_exams", { subject_code })).exams);
  }
  return listed;
}

/** Title → "kind [sequence]", for every listed Exam. */
async function kindsByTitle(colzes: ColzesTestClient): Promise<Record<string, string>> {
  const listed = await allListed(colzes);
  return Object.fromEntries(listed.map((e) => [e.title, e.sequence === null ? e.kind : `${e.kind} ${e.sequence}`]));
}

async function kindOf(colzes: ColzesTestClient, examId: string) {
  const exam = (await allListed(colzes)).find((e) => e.id === examId)!;
  return { kind: exam.kind, sequence: exam.sequence, kind_source: exam.kind_source };
}

async function withRecuperacioTitles(stub?: UpcommonsStub) {
  stub ??= await useUpcommonsStub({
    exams: [...recordedExams(), ...recuperacioExams()],
    contents: withExamTexts(HEADERS),
  });
  const { seedPath } = await buildSeedFrom(stub, { scope: ALL_SCHOOLS });
  return { stub, seedPath };
}

/** What each real title is expected to parse as. */
const EXPECTED_KINDS = {
  // Standalone: a Resit, also when the title says "final" or names the plan semester.
  "Examen Recuperació": "resit",
  "Exàmen sistemes de representació (Recuperació)": "resit",
  "FONAMENTS MATEMÀTICS (Examen de recuperació, 2n quadrimestre)": "resit",
  "Òptica visual (Examen 2n quadrimestre, recuperació)": "resit",
  "Examen recuperación": "resit",
  "Examen final de recuperación": "resit",
  "C2 - PROVA FINAL - Recuperació (Q1) [Curs 2019-2020]": "resit",

  // Qualified: the kind of what it retakes.
  "SEGURETAT EN SISTEMES INFORMÀTICS (Recuperació control)": "quiz",
  "MFLU. Recuperació primer control parcial (Curs 2018-19)": "quiz 1",
  "ANALISI I DISSENY D'ALGORITMES (Recuperacio 1r parcial)": "partial 1",
  "ECONOMIA I EMPRESA (Examen recuperació parcial 1r quadrimestre)": "partial",
  "ECONOMÍA & EMPRESA (Examen recuperación del parcial 2n quadrimestre)": "partial",
  // Two Partials at once: a Partial, with no single number.
  "ELECTRÒNICA (Examen recuperació parcials 1 i 2 1r quadrimestre)": "partial",

  // Qualified by something that isn't a kind (topics, lab, a part, a bare number): unknown.
  "MECÀNICA DE FLUIDS (Examen de recuperació tema 4 2n quadrimestre)": "unknown",
  "MECÀNICA DE FLUIDS (Examen de recuperació temes 1,2 i 3 1r quadrimestre)": "unknown",
  "Examen de Recuperació de Laboratori": "unknown",
  "SODX - Examen Final: Recuperació Part 1(Curs 2016-2017)": "unknown",
  "Recuperación 2": "unknown",

  // "Recuperació de la Informació" is a Subject (FIB, EPSEVG), never a retake.
  "RECUPERACIÓ DE LA INFORMACIÓ. Control 1 (Curs 2013-2014)": "quiz 1",
  "RECUPERACIÓ DE LA INFORMACIÓ (Examen 1r quadrimestre)": "unknown",
};

describe('"Recuperació" in titles and headers', () => {
  it("parses every recorded real title: standalone is a Resit, a retake of a Partial or Control keeps that kind", async () => {
    const { stub, seedPath } = await withRecuperacioTitles();
    const colzes = await startColzes({ stub, seedPath });
    expect(await kindsByTitle(colzes)).toEqual(EXPECTED_KINDS);
  });

  it("finds Resits with the kind filter", async () => {
    const { stub, seedPath } = await withRecuperacioTitles();
    const colzes = await startColzes({ stub, seedPath });
    const { exams, kind_counts } = await colzes.callTool("list_exams", { subject_code: "270204", kind: "resit" });
    expect(exams.map((e: ListedExam) => e.id)).toEqual([FIB_RECUPERACIO]);
    expect(kind_counts).toMatchObject({ resit: 1 });
  });

  it("reads the same vocabulary from downloaded headers, as conservatively", async () => {
    const { stub, seedPath } = await withRecuperacioTitles();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    for (const exam_id of Object.keys(HEADERS)) await colzes.callTool("get_exam", { exam_id });

    expect(await kindOf(colzes, RECUPERACION_2)).toEqual({ kind: "resit", sequence: null, kind_source: "text" });
    expect(await kindOf(colzes, TEMA_4)).toEqual({ kind: "partial", sequence: 2, kind_source: "text" });
    const none = { kind: "unknown", sequence: null, kind_source: "none" };
    expect(await kindOf(colzes, TEMES_1_2_3)).toEqual(none);
    expect(await kindOf(colzes, LABORATORI)).toEqual(none);
    expect(await kindOf(colzes, RI_1R_QUADRIMESTRE)).toEqual(none);
  });

  it("re-reads cached texts with the new rules on the next start, offline", async () => {
    const { stub, seedPath } = await withRecuperacioTitles();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    await colzes.callTool("get_exam", { exam_id: RECUPERACION_2 });
    await colzes.close();
    simulateTextKindsFromOlderHeaderParser(colzes.dataDir);

    const content = stub.requestsOf("content").length;
    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    expect(await kindOf(later, RECUPERACION_2)).toEqual({ kind: "resit", sequence: null, kind_source: "text" });
    expect(stub.requestsOf("content")).toHaveLength(content);
  });

  it("recomputes a seed's kinds from its titles offline (colzes reparse-seed)", async () => {
    const { stub, seedPath } = await withRecuperacioTitles();
    const oldSeed = simulateSeedFromOlderTitleParser(seedPath);
    const before = stub.requests.length;

    const { changed } = reparseSeedFile(oldSeed);
    expect(stub.requests).toHaveLength(before); // no UPCommons traffic

    expect(changed).toBe(Object.values(EXPECTED_KINDS).filter((k) => k === "resit").length);
    const colzes = await startColzes({ stub, seedPath: oldSeed });
    expect(await kindsByTitle(colzes)).toEqual(EXPECTED_KINDS);
  });

  it("gives an existing install the new kinds on its next start, once, keeping downloaded Exams and text-derived kinds", async () => {
    const { stub, seedPath } = await withRecuperacioTitles();
    // An install from the previous release, with two restricted Exams downloaded.
    const oldSeed = simulateSeedFromOlderTitleParser(seedPath);
    const old = await startColzes({ stub, seedPath: oldSeed, sessionToken: stub.issueToken() });
    expect(await kindOf(old, FIB_RECUPERACIO)).toMatchObject({ kind: "unknown" });
    await old.callTool("get_exam", { exam_id: FIB_RECUPERACIO });
    await old.callTool("get_exam", { exam_id: TEMA_4 });
    await old.close();

    // The new release ships the re-parsed seed.
    reparseSeedFile(oldSeed);
    const content = stub.requestsOf("content").length;
    const upgraded = await startColzes({ stub, seedPath: oldSeed, dataDir: old.dataDir });
    expect(upgraded.logs.some((l) => /rebuilt the index/.test(l))).toBe(true);
    expect(await kindsByTitle(upgraded)).toEqual({ ...EXPECTED_KINDS, [titleOf(TEMA_4)]: "partial 2" });

    const listed = await allListed(upgraded);
    expect(listed.find((e) => e.id === FIB_RECUPERACIO)).toMatchObject({ kind: "resit", kind_source: "title", cached: true });
    expect(listed.find((e) => e.id === TEMA_4)).toMatchObject({ kind: "partial", kind_source: "text", cached: true });
    await upgraded.callTool("get_exam", { exam_id: TEMA_4 });
    expect(stub.requestsOf("content")).toHaveLength(content);
    const loadedAt = (await upgraded.callTool("status")).index.seed_loaded_at;
    await upgraded.close();

    const later = await startColzes({ stub, seedPath: oldSeed, dataDir: old.dataDir });
    expect(later.logs.some((l) => /rebuilt the index/.test(l))).toBe(false);
    expect((await later.callTool("status")).index.seed_loaded_at).toBe(loadedAt);
  });
});

function titleOf(examId: string): string {
  return recuperacioExams().find(({ item }) => item.uuid === examId)!.item.name;
}
