import { describe, expect, it } from "vitest";
import { olderElectrotecniaExams, recordedExams, similarNameExams, titleVariantExams } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

/**
 * Every recorded Subject: the default fixtures, the title variants, the older
 * ELECTROTÈCNIA codes and the near-identical names (FÍSICA I under two codes,
 * ASTROFÍSICA I COSMOLOGIA, CÀLCUL INFINITESIMAL I, EL SISTEMA ELÈCTRIC…).
 */
async function colzesWithSimilarNames() {
  const stub = await useUpcommonsStub({
    exams: [...recordedExams(), ...titleVariantExams(), ...olderElectrotecniaExams(), ...similarNameExams()],
  });
  const { seedPath } = await buildSeedFrom(stub);
  const colzes = await startColzes({ stub, seedPath });
  return async (query: string, filters: { school?: string; degree_plan?: string } = {}) => {
    const { subjects } = await colzes.callTool("find_subjects", { query, ...filters });
    return (subjects as { code: string; name: string; match: string }[]).map((s) => `${s.match}: ${s.name} - ${s.code}`);
  };
}

describe("find_subjects ranking", () => {
  it('puts every FÍSICA I first for "fisica i", and leaves FÍSICA II out', async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("fisica i")).toEqual([
      "name: FÍSICA I - 240016", // 8 Exams
      "name: FÍSICA I - 21763", // 1 Exam
      "fragment: ASTROFÍSICA I COSMOLOGIA - 230488",
    ]);
  });

  it("ranks an exact code first", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("240016")).toEqual(["code: FÍSICA I - 240016"]);
    expect(await find("240ar021")).toEqual(["code: SISTEMES DE CONTROL NO LINEALS - 240AR021"]);
  });

  it("treats Roman and Arabic numerals as equal, and never I as II", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("física 1")).toEqual(["name: FÍSICA I - 240016", "name: FÍSICA I - 21763"]);
    expect(await find("FISICA 2")).toEqual(["name: FÍSICA II - 22861", "name: FÍSICA II - 240026"]);
    expect(await find("fisica ii")).toEqual(await find("FISICA 2"));
    // CÀLCUL II stays out; CÀLCUL INFINITESIMAL I matches word by word.
    expect(await find("calcul 1")).toEqual(["name: CÀLCUL I - 240012", "words: CÀLCUL INFINITESIMAL I - 21702"]);
  });

  it("matches names whatever their accents", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("termotecnia")).toEqual(["name: TERMOTÈCNIA - 240782"]);
    expect(await find("ÀLGEBRA LINÈAL")).toEqual(["name: ÀLGEBRA LINEAL - 21701", "name: ÀLGEBRA LINEAL - 240011"]);
  });

  it("ranks acronym matches", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("MN")).toEqual(["acronym: MÈTODES NUMÈRICS - 240032"]);
  });

  it("ranks names that start with the query before names that only contain its words", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("control")).toEqual([
      "prefix: CONTROL DIGITAL - 240754",
      "prefix: CONTROL NO LINEAL, ÒPTIM I PREDICTIU - 240IAU21",
      "words: SISTEMES DE CONTROL NO LINEALS - 240AR021",
      "words: SISTEMES DE CONTROL LINEAL MULTIVARIABLE - 240AR011",
    ]);
    // Within a tier, the name the query covers best comes first.
    expect(await find("termo")).toEqual(["prefix: TERMOTÈCNIA - 240782", "prefix: TERMODINÀMICA - 23705"]);
  });

  it("matches every query word at the start of a name word, in order", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("sistemes control")).toEqual([
      "words: SISTEMES DE CONTROL NO LINEALS - 240AR021",
      "words: SISTEMES DE CONTROL LINEAL MULTIVARIABLE - 240AR011",
    ]);
    expect(await find("control sistemes")).toEqual([]);
  });

  it("falls back to fragments inside words", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("isica")).toEqual([
      "fragment: FÍSICA I - 240016",
      "fragment: FÍSICA I - 21763",
      "fragment: FÍSICA II - 22861",
      "fragment: FÍSICA II - 240026",
      "fragment: FÍSICA DE FLUIDS - 230487",
      "fragment: ASTROFÍSICA I COSMOLOGIA - 230488",
    ]);
  });

  it("forgives typos as a last resort, closest names first", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("fisca")).toEqual([
      "fuzzy: FÍSICA I - 240016",
      "fuzzy: FÍSICA I - 21763",
      "fuzzy: FÍSICA II - 22861",
      "fuzzy: FÍSICA II - 240026",
      "fuzzy: FÍSICA DE FLUIDS - 230487",
    ]);
    // One letter added: ELECTROTÈCNIA, but not ELECTRÒNICA (three edits away).
    expect(await find("electrotecnica")).toEqual([
      "fuzzy: ELECTROTÈCNIA - 23702",
      "fuzzy: ELECTROTÈCNIA - 240053",
      "fuzzy: ELECTROTÈCNIA - 240761",
    ]);
  });

  it("adds fuzzy matches after the sure ones only when those are few", async () => {
    const find = await colzesWithSimilarNames();
    // One sure match: the Subjects one edit away follow it.
    const sistema = await find("sistema");
    expect(sistema[0]).toBe("words: EL SISTEMA ELÈCTRIC - 820731");
    expect(sistema.slice(1)).toContain("fuzzy: SENYALS I SISTEMES - 230088");
    expect(sistema.slice(1).every((s) => s.startsWith("fuzzy: "))).toBe(true);
    // Five sure matches: EL SISTEMA ELÈCTRIC, one edit away, is left out.
    const sistemes = await find("sistemes");
    expect(sistemes).toHaveLength(5);
    expect(sistemes.some((s) => s.startsWith("fuzzy: "))).toBe(false);
  });

  it("doesn't bend short words or numerals", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("fisica iii")).toEqual([]);
    expect(await find("MMI")).toEqual([]);
  });

  it("ranks within the School and Degree Plan filters", async () => {
    const find = await colzesWithSimilarNames();
    expect(await find("fisica i", { degree_plan: "ENGINYERIA QUÍMICA" })).toEqual(["name: FÍSICA I - 21763"]);
    expect(await find("fisca", { school: "ETSEIB", degree_plan: "GETI" })).toEqual([
      "fuzzy: FÍSICA I - 240016",
      "fuzzy: FÍSICA II - 240026",
      "fuzzy: FÍSICA DE FLUIDS - 230487",
    ]);
  });

  it("tells the agent how confident each match is", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });
    const { tools } = await colzes.client.listTools();
    const tool = tools.find((t) => t.name === "find_subjects");
    expect(tool?.description).toMatch(/fuzzy/);
    const subject = (tool?.outputSchema?.properties?.subjects as { items: { properties: Record<string, { enum?: string[] }> } })
      .items.properties;
    expect(subject.match?.enum).toEqual(["code", "name", "acronym", "prefix", "words", "fragment", "fuzzy", "live"]);
  });
});
