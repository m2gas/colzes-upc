import { describe, expect, it } from "vitest";
import { containsAnyWord, searchWords } from "../src/store/search-text.js";
import { OPEN_WITHOUT_TEXT } from "./fixtures/upcommons/contents.js";
import {
  EXAMS_COMMUNITY,
  outsideSeedExams,
  recordedExams,
  similarNameExams,
  type StubExam,
} from "./fixtures/upcommons/index.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

const ETSEIB = "Escola Tècnica Superior d'Enginyeria Industrial de Barcelona";
const FIB = "Facultat d'Informàtica de Barcelona";
const GETI_2010 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2010)";
const GETI_2022 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)";
const MEI_2014 = "MÀSTER UNIVERSITARI EN ENGINYERIA INDUSTRIAL (Pla 2014)";
const ALL = { label: "UPC", scopes: [{ id: EXAMS_COMMUNITY }] };

/** Clones a recorded Exam under a synthetic id, Subject, School, Degree Plan and issue date. */
function makeExam(
  n: number,
  options: {
    course: string;
    title?: string;
    school?: string;
    degreePlan?: string;
    issued?: string;
    uuid?: string;
  },
): StubExam {
  const base = recordedExams().find((e) => e.item.metadata["dc.audience.course"]?.[0]?.value === "FÍSICA I - 240016")!;
  const copy = structuredClone(base);
  const uuid = options.uuid ?? `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const title = options.title ?? `${options.course.split(" - ")[0]} (Examen final)`;
  Object.assign(copy.item, { uuid, id: uuid, handle: `2117/990${n}`, name: title });
  copy.item.metadata["dc.title"] = [{ value: title, language: null }];
  copy.item.metadata["dc.audience.course"] = [{ value: options.course, language: null }];
  if (options.school) copy.item.metadata["dc.audience.mediator"] = [{ value: options.school, language: null }];
  if (options.degreePlan) copy.item.metadata["dc.audience.degree"] = [{ value: options.degreePlan, language: null }];
  if (options.issued) copy.item.metadata["dc.date.issued"] = [{ value: options.issued, language: null }];
  copy.item.metadata["dc.identifier.uri"] = [{ value: `https://hdl.handle.net/2117/990${n}`, language: null }];
  copy.scopes = [EXAMS_COMMUNITY];
  return copy;
}

describe("shorthand matching (acronym + numeral and prefix + numeral)", () => {
  it("matches F1, M2, PRO1, MMI, MM1, MM2, Q2 locally with strict Roman/Arabic rules and zero live lookups", async () => {
    const extra: StubExam[] = [
      makeExam(1, { course: "MATEMÀTIQUES I - 210102" }),
      makeExam(2, { course: "MATEMÀTIQUES II - 210107" }),
      makeExam(3, { course: "QUÍMICA I - 240014" }),
      makeExam(4, { course: "QUÍMICA II - 240024" }),
      makeExam(5, { course: "MÈTODES MATEMÀTICS I - 230456" }),
      makeExam(6, { course: "MÈTODES MATEMÀTICS II - 230461" }),
      makeExam(7, { course: "MÈTODES MATEMÀTICS I ESTADÍSTICA - 17357" }),
      makeExam(8, { course: "PROGRAMACIÓ 2 - 270005", school: FIB }),
    ];
    const exams = [
      ...recordedExams(),
      ...similarNameExams(),
      ...outsideSeedExams().map((e) => ({ ...e, scopes: [EXAMS_COMMUNITY] })),
      ...extra,
    ];
    const stub = await useUpcommonsStub({ exams });
    const { seedPath } = await buildSeedFrom(stub, { scope: ALL });
    const colzes = await startColzes({ stub, seedPath });
    const before = stub.requestsOf("discover").length;

    const find = async (query: string) => {
      const { subjects } = await colzes.callTool("find_subjects", { query });
      return (subjects as { code: string; name: string; match: string }[]).map((s) => `${s.match}: ${s.name} - ${s.code}`);
    };

    expect(await find("F1")).toEqual(["prefix: FÍSICA I - 240016", "prefix: FÍSICA I - 21763"]);
    expect(await find("F2")).toEqual(["prefix: FÍSICA II - 22861", "prefix: FÍSICA II - 240026"]);
    expect(await find("M1")).toEqual(["prefix: MATEMÀTIQUES I - 210102", "words: MÈTODES MATEMÀTICS I - 230456"]);
    expect(await find("M2")).toEqual(["prefix: MATEMÀTIQUES II - 210107", "words: MÈTODES MATEMÀTICS II - 230461"]);
    expect(await find("Q1")).toEqual(["prefix: QUÍMICA I - 240014"]);
    expect(await find("Q2")).toEqual(["prefix: QUÍMICA II - 240024"]);

    // PRO1 finds both PROGRAMACIÓ I and ALGORÍSMIA I PROGRAMACIÓ 1, never PROGRAMACIÓ 2 or PROGRAMACIÓ I ESTRUCTURES DE DADES.
    expect(await find("PRO1")).toEqual([
      "prefix: PROGRAMACIÓ I - 340371",
      "words: ALGORÍSMIA I PROGRAMACIÓ 1 - 270204",
    ]);
    expect(await find("PRO2")).toEqual(["prefix: PROGRAMACIÓ 2 - 270005"]);

    // MMI / MM1 / MM 1 / MM I all hit MÈTODES MATEMÀTICS I only (never II, never I ESTADÍSTICA).
    for (const q of ["MMI", "MM1", "MM 1", "MM I"]) {
      expect(await find(q), q).toEqual(["acronym: MÈTODES MATEMÀTICS I - 230456"]);
    }
    for (const q of ["MM2", "MMII", "MM 2", "MM II"]) {
      expect(await find(q), q).toEqual(["acronym: MÈTODES MATEMÀTICS II - 230461"]);
    }

    // All shorthand hits are local sure matches: zero liveLookup requests.
    expect(stub.requestsOf("discover")).toHaveLength(before);

    // Numerals never bend, even for 4+ char shorthands in fuzzy fallback.
    expect(await find("F3")).toEqual([]);
    expect(await find("PRO3")).toEqual([]);
    expect(await find("MM3")).toEqual([]);
  });
});

describe("fast containsAnyWord token scan", () => {
  it("matches accented, middle-dot, multi-token, and prefix words without offset maps", () => {
    const text = "Problema 1 (cinemàtica): càlcul d'incerteses en un sistema intel·ligent.";
    expect(containsAnyWord(text, searchWords("cinematica"))).toBe(true);
    expect(containsAnyWord(text, searchWords("d'incerteses"))).toBe(true);
    expect(containsAnyWord(text, searchWords("intelligent"))).toBe(true);
    expect(containsAnyWord(text, searchWords("cinem*"))).toBe(true);
    expect(containsAnyWord(text, searchWords("termodinamica"))).toBe(false);
    expect(containsAnyWord("", searchWords("cinematica"))).toBe(false);
    expect(containsAnyWord(text, [])).toBe(false);
  });

  it("scans a large cached Exam text in a few milliseconds", () => {
    const big = "Enunciat: resol l'equació diferencial del circuit elèctric amb resistència i condensador.\n".repeat(700);
    const words = searchWords("cinematica");
    // Warm up once before timing so cold JIT + parallel Vitest worker load do not flake the budget.
    containsAnyWord("Enunciat de prova.", words);
    const started = performance.now();
    expect(containsAnyWord(big, words)).toBe(false);
    expect(containsAnyWord(`${big}\nProblema final de cinemàtica.`, words)).toBe(true);
    expect(performance.now() - started).toBeLessThan(250);
  });
});

describe("3-tier default fallback and Degree Plan shorthand", () => {
  it("falls back to default School before all Schools when default Degree Plan has no match", async () => {
    const fibElectrotecnia = makeExam(10, {
      course: "ELECTROTÈCNIA - 279999",
      school: FIB,
      degreePlan: "GRAU EN CIÈNCIA I ENGINYERIA DE DADES (Pla 2017)",
    });
    const stub = await useUpcommonsStub({
      exams: [
        ...recordedExams(),
        ...outsideSeedExams().map((e) => ({ ...e, scopes: [EXAMS_COMMUNITY] })),
        fibElectrotecnia,
      ],
    });
    const { seedPath } = await buildSeedFrom(stub, { scope: ALL });
    const colzes = await startColzes({ stub, seedPath });

    // Set default via Degree Plan shorthand "GETI 2022".
    const setRes = await colzes.callTool("set_default", { school: "ETSEIB", degree_plan: "GETI 2022" });
    expect(setRes).toMatchObject({ saved: true, default: { state: "set", school: ETSEIB, degree_plan: GETI_2022 } });

    // Tier 1: matches inside (ETSEIB, GETI 2022).
    const tier1 = await colzes.callTool("find_subjects", { query: "F1" });
    expect(tier1.subjects.map((s: { code: string }) => s.code)).toEqual(["240016"]);
    expect(tier1.default.applied).toBe(true);

    // Tier 2: ELECTROTÈCNIA is not in GETI 2022, but is in ETSEIB (240761) AND FIB (279999).
    // Intermediate fallback returns only ETSEIB's Subject, not FIB's.
    const tier2 = await colzes.callTool("find_subjects", { query: "electrotecnia" });
    expect(tier2.subjects.map((s: { code: string }) => s.code)).toEqual(["240761"]);
    expect(tier2.default).toMatchObject({
      applied: false,
      school: ETSEIB,
      degree_plan: GETI_2022,
      note: expect.stringMatching(/default School.*use_default: false/i),
    });

    // Explicit use_default: false shows both Schools.
    const allSchools = await colzes.callTool("find_subjects", { query: "electrotecnia", use_default: false });
    expect(allSchools.subjects.map((s: { code: string }) => s.code)).toEqual(expect.arrayContaining(["240761", "279999"]));

    // Tier 3: PRO1 is not in ETSEIB at all -> falls back to every School.
    const tier3 = await colzes.callTool("find_subjects", { query: "PRO1" });
    expect(tier3.subjects.map((s: { code: string }) => s.code)).toEqual(expect.arrayContaining(["340371", "270204"]));
    expect(tier3.default).toMatchObject({ applied: false, note: expect.stringMatching(/every School/) });
  });

  it("matches Degree Plan shorthand cleanly in set_default (GETI 2022, MEI) while refusing ambiguous GETI", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    // Bare GETI is ambiguous across 2010 and 2022 plans.
    const ambiguous = await colzes.callTool("set_default", { school: "ETSEIB", degree_plan: "GETI" });
    expect(ambiguous).toMatchObject({ saved: false, degree_plan_options: [GETI_2010, GETI_2022] });

    // GETI 2022 resolves unambiguously.
    const geti2022 = await colzes.callTool("set_default", { school: "ETSEIB", degree_plan: "GETI 2022" });
    expect(geti2022).toMatchObject({ saved: true, default: { school: ETSEIB, degree_plan: GETI_2022 } });

    // MEI (dropping "Universitari") resolves unambiguously at ETSEIB.
    const mei = await colzes.callTool("set_default", { school: "ETSEIB", degree_plan: "MEI" });
    expect(mei).toMatchObject({ saved: true, default: { school: ETSEIB, degree_plan: MEI_2014 } });

    // MUEI still resolves too.
    const muei = await colzes.callTool("set_default", { school: "ETSEIB", degree_plan: "MUEI" });
    expect(muei).toMatchObject({ saved: true, default: { school: ETSEIB, degree_plan: MEI_2014 } });

    // Shorthand degree_plan filter also works in find_subjects.
    const filtered = await colzes.callTool("find_subjects", { query: "F1", degree_plan: "GETI 2022" });
    expect(filtered.subjects.map((s: { code: string }) => s.code)).toEqual(["240016"]);
  });
});

describe("bounded list_exams, language notes, and compact JSON", () => {
  it("caps list_exams at 30 by default, reports total_exams and cached_count, and honors explicit limit including 0", async () => {
    const base = recordedExams();
    // Move OPEN_WITHOUT_TEXT to an older year so it falls outside the default top-30 window.
    const openExam = base.find((e) => e.item.uuid === OPEN_WITHOUT_TEXT)!;
    openExam.item.metadata["dc.date.issued"] = [{ value: "2001-06-01", language: null }];
    // Add 30 newer Exams for 240016 (total > 30).
    const extra = Array.from({ length: 30 }, (_, i) =>
      makeExam(100 + i, {
        course: "FÍSICA I - 240016",
        title: `FÍSICA I (Examen final ${i + 1})`,
        school: ETSEIB,
        degreePlan: GETI_2022,
        issued: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
      }),
    );
    const stub = await useUpcommonsStub({ exams: [...base, ...extra] });
    const { seedPath } = await buildSeedFrom(stub, { scope: ALL });
    const colzes = await startColzes({ stub, seedPath });

    const before = await colzes.callTool("list_exams", { subject_code: "240016" });
    expect(before.exams).toHaveLength(30);
    expect(before.total_exams).toBe(38);
    expect(before.cached_count).toBe(0);

    // Cache the older Exam (not in the newest 30).
    await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });

    const after = await colzes.callTool("list_exams", { subject_code: "240016" });
    expect(after.exams).toHaveLength(30);
    expect(after.total_exams).toBe(38);
    expect(after.cached_count).toBe(1);

    const small = await colzes.callTool("list_exams", { subject_code: "240016", limit: 5 });
    expect(small.exams).toHaveLength(5);
    expect(small.total_exams).toBe(38);
    expect(small.cached_count).toBe(1);

    const unlimited = await colzes.callTool("list_exams", { subject_code: "240016", limit: 0 });
    expect(unlimited.exams).toHaveLength(38);
    expect(unlimited.total_exams).toBe(38);
    expect(unlimited.cached_count).toBe(1);
  });

  it("includes a helpful note naming cat, spa, eng when language is unrecognized in list_exams and search_exams", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    const badList = await colzes.callTool("list_exams", { subject_code: "240016", language: "french" });
    expect(badList.exams).toEqual([]);
    expect(badList.note).toMatch(/cat/);
    expect(badList.note).toMatch(/spa/);
    expect(badList.note).toMatch(/eng/);

    const badSearch = await colzes.callTool("search_exams", { query: "examen", language: "fr" });
    expect(badSearch.exams).toEqual([]);
    expect(badSearch.note).toMatch(/cat/);
    expect(badSearch.note).toMatch(/spa/);
    expect(badSearch.note).toMatch(/eng/);

    // Recognized codes and aliases produce no warning note even when 0 Exams match.
    const emptyKnownList = await colzes.callTool("list_exams", { subject_code: "240016", language: "eng" });
    expect(emptyKnownList.exams).toEqual([]);
    expect(emptyKnownList.note).toBeUndefined();

    const emptyKnownSearch = await colzes.callTool("search_exams", {
      subject_code: "240016",
      query: "examen",
      language: "english",
    });
    expect(emptyKnownSearch.exams).toEqual([]);
    expect(emptyKnownSearch.note).toBeUndefined();
  });

  it("serializes structured tool output as compact JSON without pretty-print indentation", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    for (const [tool, args] of [
      ["find_subjects", { query: "F1" }],
      ["list_exams", { subject_code: "240016" }],
      ["status", {}],
    ] as const) {
      const raw = await colzes.callToolRaw(tool, args);
      const text = (raw.content[0] as { type: string; text: string }).text;
      expect(text, tool).toBe(JSON.stringify(raw.structuredContent));
      expect(text, tool).not.toContain("\n  ");
    }
  });
});
