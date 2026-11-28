import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import {
  FISICA_I,
  FISICA_I_OPEN,
  FISICA_I_RESTRICTED,
  RESTRICTED,
  withContentForEveryExam,
  withExamTexts,
  type StubContents,
} from "./fixtures/upcommons/contents.js";
import { recordedExams, titleVariantExams } from "./fixtures/upcommons/index.js";
import {
  buildSeedFrom,
  simulateOlderStore,
  simulateStoreBeforeTextKinds,
  startColzes,
  useUpcommonsStub,
  type ColzesTestClient,
} from "./support/harness.js";
import type { TrafficCategory, UpcommonsStub } from "./support/upcommons-stub.js";

// Real ETSEIB Exams whose titles name no kind (kind "unknown" from the title), except RESTRICTED.
/** "SISTEMES DE CONTROL NO LINEALS (Examen 2n quadrimestre)", Subject 240AR021. */
const CONTROL_NO_LINEALS = "1072d21e-a736-4405-9613-ff87cff55ed2";
/** "SISTEMES DE CONTROL LINEAL MULTIVARIABLE (Examen 1r quadrimestre)", Subject 240AR011. */
const CONTROL_MULTIVARIABLE = "f8b5f8d7-6dc5-42c2-968d-459f8ec40fa8";
/** "CONTROL DIGITAL (Examen, 1er quadrimestre)", Subject 240754 (a title variant). */
const CONTROL_DIGITAL = "00b00c32-47d4-4db2-8b0a-eb393e21eac4";
/** "CONTROL NO LINEAL, ÒPTIM I PREDICTIU (Examen 2n quadrimestre)", Subject 240IAU21. */
const CONTROL_OPTIM = "6bb23670-b634-4a34-b661-60321c450460";
/** "TERMODINÀMICA (5è quadrimestre)", Subject 23705 (a title variant). */
const TERMODINAMICA = "cfae705b-5f5c-47ca-91de-fb3b3f02aaf0";
/** "FÍSICA FONAMENTAL I (Examen de pràctiques de laboratori)", Subject FÍSICA I. */
const FISICA_LAB = "868230d1-5583-472d-8ae6-0285e4fd2eab";

/**
 * Headers shaped like the real ETSEIB ones (Subject name, date, kind, the
 * student's name line, instructions, then the first problem). Lines must be Latin-1.
 */
const HEADERS: Record<string, string[]> = {
  [CONTROL_NO_LINEALS]: [
    "SISTEMES DE CONTROL NO LINEALS, 12 de juny de 2024    EXAMEN FINAL",
    "NOM COGNOMS",
    "Es valorara el plantejament que porta a la solucio.",
    "Problema 1. Un volum de control rep un cabal parcial de fluid.",
  ],
  [CONTROL_MULTIVARIABLE]: [
    "Sistemes de Control Lineal Multivariable",
    "Segon Control, amb solucions",
    "Exercici 1. Calculeu la resposta final del sistema.",
  ],
  // The Subject's own name contains "Control": that alone is no kind.
  [CONTROL_DIGITAL]: ["Examen de Control Digital", "1er quadrimestre, curs 2023-2024", "Problema 1. Discretitzeu el regulador."],
  // A header that names two kinds is ambiguous.
  [CONTROL_OPTIM]: ["CONTROL NO LINEAL, OPTIM I PREDICTIU", "1r Parcial i 2n Control", "Problema 1."],
  // Kind words only after the first problem: the body, not the header.
  [TERMODINAMICA]: [
    "TERMODINAMICA, 5e quadrimestre",
    "NOM COGNOMS",
    "Problema 1. Calculeu la temperatura final.",
    "Com a l'examen final de l'any passat, considereu un volum de control.",
  ],
  // The title says Final; the header disagrees, and the title wins.
  [RESTRICTED]: ["FISICA 1, 4 de juliol de 2025    REAVALUACIO 1a PART", "NOM COGNOMS", "Q1 Sigui un disc massis."],
};

const CATEGORIES: TrafficCategory[] = ["discover", "content", "auth", "unknown"];
const traffic = (stub: UpcommonsStub) => CATEGORIES.map((c) => stub.requestsOf(c).length);

interface ListedExam {
  id: string;
  kind: string;
  sequence: number | null;
  includes_solutions: boolean;
  kind_source: string;
}

async function etseib(contents: StubContents = withExamTexts(HEADERS)) {
  const stub = await useUpcommonsStub({ exams: [...recordedExams(), ...titleVariantExams()], contents });
  const { seedPath } = await buildSeedFrom(stub);
  // These Exams are restricted, as in UPCommons: the student is logged in.
  const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
  return { stub, seedPath, colzes };
}

async function listed(colzes: ColzesTestClient, subject_code: string, args: Record<string, unknown> = {}) {
  return colzes.callTool<{ exams: ListedExam[]; kind_counts: Record<string, number> }>("list_exams", { subject_code, ...args });
}

async function kindOf(colzes: ColzesTestClient, subject_code: string, examId: string) {
  const { exams } = await listed(colzes, subject_code);
  const { kind, sequence, includes_solutions, kind_source } = exams.find((e) => e.id === examId)!;
  return { kind, sequence, includes_solutions, kind_source };
}

describe("Exam kinds from downloaded text", () => {
  it("classifies an Exam whose title names no kind from its downloaded header, and says where the kind came from", async () => {
    const { colzes } = await etseib();

    // Not downloaded yet, and the title doesn't say.
    expect(await kindOf(colzes, "240AR021", CONTROL_NO_LINEALS)).toEqual({
      kind: "unknown",
      sequence: null,
      includes_solutions: false,
      kind_source: "none",
    });

    const read = await colzes.callTool("get_exam", { exam_id: CONTROL_NO_LINEALS });
    expect(read).toMatchObject({ kind: "final", sequence: null, includes_solutions: false, kind_source: "text" });

    expect(await kindOf(colzes, "240AR021", CONTROL_NO_LINEALS)).toEqual({
      kind: "final",
      sequence: null,
      includes_solutions: false,
      kind_source: "text",
    });
  });

  it("uses the merged kind in kind filters and kind_counts, in list_exams and search_exams alike", async () => {
    const { colzes } = await etseib();
    expect((await listed(colzes, "240AR021")).kind_counts).toMatchObject({ final: 0, unknown: 1 });

    await colzes.callTool("get_exam", { exam_id: CONTROL_NO_LINEALS });
    await colzes.callTool("get_exam", { exam_id: TERMODINAMICA }); // also mentions a "volum de control", stays unknown

    const all = await listed(colzes, "240AR021");
    expect(all.kind_counts).toMatchObject({ final: 1, unknown: 0 });
    expect((await listed(colzes, "240AR021", { kind: "final" })).exams.map((e) => e.id)).toEqual([CONTROL_NO_LINEALS]);
    expect((await listed(colzes, "240AR021", { kind: "unknown" })).exams).toEqual([]);

    const search = await colzes.callTool<{ exams: ListedExam[]; kind_counts: Record<string, number> }>("search_exams", {
      query: "volum de control",
      kind: "final",
    });
    expect(search.exams.map((e) => [e.id, e.kind, e.kind_source])).toEqual([[CONTROL_NO_LINEALS, "final", "text"]]);
    expect(search.kind_counts).toMatchObject({ final: 1, unknown: 1 });
  });

  it("reads the Partial or Quiz number and whether solutions are included from the header", async () => {
    const { colzes } = await etseib();
    await colzes.callTool("get_exam", { exam_id: CONTROL_MULTIVARIABLE });
    expect(await kindOf(colzes, "240AR011", CONTROL_MULTIVARIABLE)).toEqual({
      kind: "quiz",
      sequence: 2,
      includes_solutions: true,
      kind_source: "text",
    });
  });

  it("is conservative: the Subject's own name, several kinds, or kind words after the first problem leave it unknown", async () => {
    const { colzes } = await etseib();
    for (const exam_id of [CONTROL_DIGITAL, CONTROL_OPTIM, TERMODINAMICA]) await colzes.callTool("get_exam", { exam_id });

    const none = { kind: "unknown", sequence: null, includes_solutions: false, kind_source: "none" };
    expect(await kindOf(colzes, "240754", CONTROL_DIGITAL)).toEqual(none);
    expect(await kindOf(colzes, "240IAU21", CONTROL_OPTIM)).toEqual(none);
    expect(await kindOf(colzes, "23705", TERMODINAMICA)).toEqual(none);
  });

  it("always keeps the title's kind when the title names one", async () => {
    const { colzes } = await etseib();
    const read = await colzes.callTool("get_exam", { exam_id: RESTRICTED });
    expect(read).toMatchObject({ kind: "final", kind_source: "title" });
    expect(await kindOf(colzes, FISICA_I, RESTRICTED)).toEqual({
      kind: "final",
      sequence: null,
      includes_solutions: false,
      kind_source: "title",
    });
  });

  it("classifies every Exam sync_subject downloads", async () => {
    const base = withContentForEveryExam([...FISICA_I_OPEN, ...FISICA_I_RESTRICTED], FISICA_I_OPEN);
    const { colzes } = await etseib(
      withExamTexts({ [FISICA_LAB]: ["FISICA 1, 20 de maig de 2024    Examen parcial 2", "Problema 1."] }, { base }),
    );
    expect((await listed(colzes, FISICA_I)).kind_counts).toEqual({ final: 5, partial: 2, resit: 0, quiz: 0, unknown: 1 });

    await colzes.callTool("sync_subject", { subject_code: FISICA_I });

    expect((await listed(colzes, FISICA_I)).kind_counts).toEqual({ final: 5, partial: 3, resit: 0, quiz: 0, unknown: 0 });
    expect(await kindOf(colzes, FISICA_I, FISICA_LAB)).toMatchObject({ kind: "partial", sequence: 2, kind_source: "text" });
  });

  it("keeps text-derived kinds when a newer Colzes rebuilds the metadata from the seed, with no UPCommons content requests", async () => {
    const { stub, seedPath, colzes } = await etseib();
    await colzes.callTool("get_exam", { exam_id: CONTROL_NO_LINEALS });
    await colzes.close();
    simulateOlderStore(colzes.dataDir);

    const content = stub.requestsOf("content").length;
    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    expect(await kindOf(later, "240AR021", CONTROL_NO_LINEALS)).toMatchObject({ kind: "final", kind_source: "text" });
    expect(stub.requestsOf("content")).toHaveLength(content);
  });

  it("backfills Exams downloaded before this feature once, on start, without asking UPCommons for anything", async () => {
    const { stub, seedPath, colzes } = await etseib();
    for (const exam_id of [CONTROL_NO_LINEALS, CONTROL_MULTIVARIABLE]) await colzes.callTool("get_exam", { exam_id });
    await colzes.close();

    // An ordinary restart, to measure what every start asks UPCommons (the top-up).
    const before = traffic(stub);
    await (await startColzes({ stub, seedPath, dataDir: colzes.dataDir })).close();
    const ordinaryStart = traffic(stub).map((n, i) => n - before[i]!);

    // The same store as an older Colzes left it: text cached, no kinds read from it.
    simulateStoreBeforeTextKinds(colzes.dataDir);
    const beforeBackfill = traffic(stub);
    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    expect(traffic(stub).map((n, i) => n - beforeBackfill[i]!)).toEqual(ordinaryStart);
    expect(ordinaryStart[CATEGORIES.indexOf("content")]).toBe(0);

    expect(await kindOf(later, "240AR021", CONTROL_NO_LINEALS)).toMatchObject({ kind: "final", kind_source: "text" });
    expect(await kindOf(later, "240AR011", CONTROL_MULTIVARIABLE)).toMatchObject({ kind: "quiz", sequence: 2 });
  });

  it("lets the maintainer measure it on this machine with `colzes kind-report`, offline", async () => {
    const { stub, colzes } = await etseib();
    for (const exam_id of [CONTROL_NO_LINEALS, CONTROL_MULTIVARIABLE, CONTROL_DIGITAL, RESTRICTED]) {
      await colzes.callTool("get_exam", { exam_id });
    }
    await colzes.close();
    simulateStoreBeforeTextKinds(colzes.dataDir); // the report backfills too

    const before = traffic(stub);
    const { stdout } = await promisify(execFile)(process.execPath, ["dist/cli.js", "kind-report", "--json"], {
      env: { PATH: process.env.PATH ?? "", COLZES_DATA_DIR: colzes.dataDir, COLZES_UPCOMMONS_URL: stub.apiUrl },
    });
    expect(traffic(stub)).toEqual(before);

    const report = JSON.parse(stdout);
    expect(report.cached).toEqual({
      exams: 4,
      title_unknown: 3,
      classified_from_text: { final: 1, partial: 0, resit: 0, quiz: 1 },
      still_unknown: 1,
      title_known: { agrees: 0, disagrees: 1, text_silent: 0 },
    });
    expect(report.kind_sources.text).toBe(2);
    expect(report.exams.find((e: { id: string }) => e.id === CONTROL_DIGITAL).header).toMatch(/^Examen de Control Digital/);
  });
});
