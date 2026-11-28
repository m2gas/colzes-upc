import { describe, expect, it } from "vitest";
import { DEFAULT_SCOPE_PATH, loadHarvestScope, type HarvestScope } from "../src/config.js";
import { withExamTexts } from "./fixtures/upcommons/contents.js";
import { recordedExams, SCOPES, type StubExam } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, ETSEIB_SCOPE, startColzes, useUpcommonsStub } from "./support/harness.js";

const ALL_SCHOOLS: HarvestScope = { label: "UPC (all Schools)", scopes: [{ id: SCOPES.EXAMS }] };

/**
 * A synthetic FIB Exam, cloned from a recorded ETSEIB item: it sits only in the
 * Exàmens community, not under ETSEIB, and was uploaded long before the
 * ETSEIB seed's newest Exam, so no ETSEIB top-up would ever find it.
 */
function fibExam(): StubExam {
  const base = recordedExams()[0]!;
  const item = structuredClone(base.item);
  const uuid = "00000000-0000-4000-8000-000000001301";
  const set = (field: string, ...values: string[]) => (item.metadata[field] = values.map((value) => ({ value, language: null })));
  Object.assign(item, { uuid, id: uuid, handle: "2117/9991301", name: "XARXES DE COMPUTADORS (Examen final)" });
  set("dc.title", "XARXES DE COMPUTADORS (Examen final)");
  set("dc.identifier.uri", "https://hdl.handle.net/2117/9991301");
  set("dc.audience.course", "XARXES DE COMPUTADORS - 270020");
  set("dc.audience.degree", "GRAU EN ENGINYERIA INFORMÀTICA (Pla 2010)");
  set("dc.audience.mediator", "Facultat d'Informàtica de Barcelona");
  set("dc.date.accessioned", "2015-06-01T10:00:00Z");
  set("dc.date.issued", "2015-01-15");
  return { scopes: [SCOPES.EXAMS], item };
}

/** "SISTEMES DE CONTROL NO LINEALS (Examen 2n quadrimestre)", Subject 240AR021: its title names no kind. */
const CONTROL_NO_LINEALS = "1072d21e-a736-4405-9613-ff87cff55ed2";
const CONTROL_HEADER = [
  "SISTEMES DE CONTROL NO LINEALS, 12 de juny de 2024    EXAMEN FINAL",
  "Problema 1. Un volum de control rep un cabal de fluid.",
];

describe("every UPC School", () => {
  it("ships a scope covering the whole Exàmens community, harvested oldest upload first", async () => {
    const scope = await loadHarvestScope(DEFAULT_SCOPE_PATH);
    expect(scope.scopes.map((s) => s.id)).toEqual([SCOPES.EXAMS]);

    const stub = await useUpcommonsStub({ exams: [...recordedExams(), fibExam()] });
    const { seedPath, summary } = await buildSeedFrom(stub, { scope, pageSize: 10 });
    expect(summary).toMatchObject({ exams: 33, reportedTotal: 33, duplicatesSkipped: 0 });
    expect(new Set(stub.requestsOf("discover").map((r) => `${r.query.get("scope")} ${r.query.get("sort")}`))).toEqual(
      new Set([`${SCOPES.EXAMS} dc.date.accessioned,ASC`]),
    );

    const colzes = await startColzes({ stub, seedPath });
    expect((await colzes.callTool("find_subjects", { query: "xarxes de computadors" })).subjects).toMatchObject([
      { code: "270020", schools: ["Facultat d'Informàtica de Barcelona"], exam_count: 1 },
    ]);
    expect((await colzes.callTool("find_subjects", { query: "240016" })).subjects).toMatchObject([{ exam_count: 8 }]);
  });

  it("tops up one stream for the whole community, newest first", async () => {
    const stub = await useUpcommonsStub({ exams: [...recordedExams(), fibExam()] });
    const { seedPath } = await buildSeedFrom(stub, { scope: ALL_SCHOOLS });
    const before = stub.requestsOf("discover").length;
    await startColzes({ stub, seedPath });
    expect(stub.requestsOf("discover").slice(before).map((r) => [r.query.get("scope"), r.query.get("sort")])).toEqual([
      [SCOPES.EXAMS, "dc.date.accessioned,DESC"],
    ]);
  });

  it("upgrades an ETSEIB-only install to every School, keeping downloaded Exams and the kinds read from them", async () => {
    const stub = await useUpcommonsStub({
      exams: [...recordedExams(), fibExam()],
      contents: withExamTexts({ [CONTROL_NO_LINEALS]: CONTROL_HEADER }),
    });
    // An install from the ETSEIB-only release, with one restricted Exam downloaded.
    const { seedPath: etseibSeed } = await buildSeedFrom(stub, { scope: ETSEIB_SCOPE });
    const old = await startColzes({ stub, seedPath: etseibSeed, sessionToken: stub.issueToken() });
    await old.callTool("get_exam", { exam_id: CONTROL_NO_LINEALS });
    // Not in the ETSEIB index. Checked with list_exams: find_subjects would look it up live (ticket 14).
    expect((await old.callToolRaw("list_exams", { subject_code: "270020" })).isError).toBe(true);
    await old.close();

    // The new release ships the all-Schools seed.
    const { seedPath: allSchoolsSeed } = await buildSeedFrom(stub, { scope: ALL_SCHOOLS });
    const content = stub.requestsOf("content").length;
    const discover = stub.requestsOf("discover").length;
    const upgraded = await startColzes({ stub, seedPath: allSchoolsSeed, dataDir: old.dataDir });

    expect((await upgraded.callTool("find_subjects", { query: "270020" })).subjects).toMatchObject([
      { name: "XARXES DE COMPUTADORS", exam_count: 1 },
    ]);
    const { index } = await upgraded.callTool("status");
    expect(index).toMatchObject({ exams_indexed: 33, exams_cached: 1, top_up: { state: "succeeded", exams_added: 0 } });

    // The downloaded Exam: still cached, still searchable, kind still read from its text.
    const listing = await upgraded.callTool("list_exams", { subject_code: "240AR021" });
    expect(listing.exams).toMatchObject([{ id: CONTROL_NO_LINEALS, cached: true, kind: "final", kind_source: "text" }]);
    const hits = await upgraded.callTool("search_exams", { query: "cabal de fluid" });
    expect(hits.exams.map((e: { id: string }) => e.id)).toEqual([CONTROL_NO_LINEALS]);
    await upgraded.callTool("get_exam", { exam_id: CONTROL_NO_LINEALS });
    expect(stub.requestsOf("content")).toHaveLength(content);

    // The top-up now follows the new scope.
    expect(stub.requestsOf("discover").slice(discover).map((r) => r.query.get("scope"))).toEqual([SCOPES.EXAMS]);
  });

  it("rebuilds only once: later starts with the same seed keep the index as it is", async () => {
    const stub = await useUpcommonsStub({ exams: [...recordedExams(), fibExam()] });
    const { seedPath: etseibSeed } = await buildSeedFrom(stub, { scope: ETSEIB_SCOPE });
    const { seedPath: allSchoolsSeed } = await buildSeedFrom(stub, { scope: ALL_SCHOOLS });
    const first = await startColzes({ stub, seedPath: etseibSeed });
    await first.close();

    const upgraded = await startColzes({ stub, seedPath: allSchoolsSeed, dataDir: first.dataDir });
    const loadedAt = (await upgraded.callTool("status")).index.seed_loaded_at;
    expect(upgraded.logs.some((l) => /rebuilt the index/.test(l))).toBe(true);
    await upgraded.close();

    const later = await startColzes({ stub, seedPath: allSchoolsSeed, dataDir: first.dataDir });
    expect((await later.callTool("status")).index).toMatchObject({ seed_loaded_at: loadedAt, exams_indexed: 33 });
    expect(later.logs.some((l) => /rebuilt the index/.test(l))).toBe(false);
  });
});
