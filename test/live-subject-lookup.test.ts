import { describe, expect, it } from "vitest";
import { EXAMS_COMMUNITY, outsideSeedExams, recordedExams, type StubExam } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, simulateOlderStore, startColzes, useUpcommonsStub } from "./support/harness.js";
import type { UpcommonsStub } from "./support/upcommons-stub.js";

/**
 * Ticket 14: when the local index has nothing (or only fuzzy guesses) for a
 * `find_subjects` query, Colzes asks UPCommons' discover API, adds the matching
 * Exams' metadata to the index and returns them as `match: "live"`.
 *
 * The seed covers ETSEIB only; `outsideSeedExams()` are real FIB, EPSEVG and
 * ETSETB Exams that only a search of the whole Exams community finds.
 */

type Subject = { code: string; name: string; exam_count: number; match: string; schools: string[]; degree_plans: string[] };
type FindResult = { subjects: Subject[]; note?: string };

/** A stub serving the recorded ETSEIB Exams plus Exams outside the seed's scope, and a store seeded with ETSEIB only. */
async function seededWithOutsideExams(extra: StubExam[] = []) {
  const stub = await useUpcommonsStub({ exams: [...recordedExams(), ...outsideSeedExams(), ...extra] });
  const { seedPath } = await buildSeedFrom(stub);
  return { stub, seedPath };
}

function discoverSince(stub: UpcommonsStub, before: number) {
  return stub.requestsOf("discover").slice(before);
}

const label = (s: Subject) => `${s.match}: ${s.name} - ${s.code}`;

describe("find_subjects: live lookup for Subjects missing from the index", () => {
  it("asks UPCommons when nothing matches locally, adds the Subject's Exams and lists them", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath });
    const discoverBefore = stub.requestsOf("discover").length;
    const contentBefore = stub.requestsOf("content").length;

    const result: FindResult = await colzes.callTool("find_subjects", { query: "Programació 1" });

    // Both real Subjects whose names match; "PROGRAMACIÓ I ESTRUCTURES DE DADES"
    // also matched UPCommons' phrase search ("programacio i") but not our tiers.
    expect(result.subjects.map(label)).toEqual([
      "live: PROGRAMACIÓ I - 340371",
      "live: ALGORÍSMIA I PROGRAMACIÓ 1 - 270204",
    ]);
    expect(result.subjects[1]).toMatchObject({
      exam_count: 3,
      schools: ["Facultat d'Informàtica de Barcelona"],
      degree_plans: ["GRAU EN CIÈNCIA I ENGINYERIA DE DADES (Pla 2017)"],
    });
    expect(result.note).toMatch(/UPCommons/);

    // It searched the whole Exams community, by course, and downloaded nothing.
    const lookup = discoverSince(stub, discoverBefore);
    expect(lookup.length).toBeGreaterThanOrEqual(1);
    for (const r of lookup) {
      expect(r.query.get("scope")).toBe(EXAMS_COMMUNITY);
      expect(r.query.get("query")).toMatch(/^dc\.audience\.course:"/);
    }
    expect(stub.requestsOf("content")).toHaveLength(contentBefore);

    // The new Exams are in the index like any other.
    const listing = await colzes.callTool("list_exams", { subject_code: "270204" });
    expect(listing.exams).toHaveLength(3);
    // Titles parse as usual ("Examen Recuperació" names no kind the title parser knows yet).
    expect(listing.kind_counts).toMatchObject({ final: 1, partial: 1 });
    expect((await colzes.callTool("search_exams", { query: "algorísmia" })).total_matches).toBe(3);
    // The phrase-only hit was left out of the index.
    expect((await colzes.callToolRaw("list_exams", { subject_code: "230906" })).isError).toBe(true);
  });

  it("keeps what it added across restarts, found locally without asking again", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const first = await startColzes({ stub, seedPath });
    await first.callTool("find_subjects", { query: "programacio 1" });
    await first.close();

    const later = await startColzes({ stub, dataDir: first.dataDir });
    const before = stub.requestsOf("discover").length;
    const result: FindResult = await later.callTool("find_subjects", { query: "programacio 1" });

    expect(result.subjects.map(label)).toEqual([
      "name: PROGRAMACIÓ I - 340371",
      "words: ALGORÍSMIA I PROGRAMACIÓ 1 - 270204",
    ]);
    expect(result.note).toBeUndefined();
    expect(discoverSince(stub, before)).toHaveLength(0);
  });

  it("finds a Subject by its official code", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath });

    const result: FindResult = await colzes.callTool("find_subjects", { query: "270204" });

    expect(result.subjects.map(label)).toEqual(["live: ALGORÍSMIA I PROGRAMACIÓ 1 - 270204"]);
  });

  it("makes no request when the index has a strong match", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath });
    const before = stub.requestsOf("discover").length;

    for (const query of ["física", "240016", "electrotecnia", "fisica 1"]) {
      const result: FindResult = await colzes.callTool("find_subjects", { query });
      expect(result.subjects.length).toBeGreaterThan(0);
      expect(result.subjects.every((s) => s.match !== "live")).toBe(true);
    }
    expect(discoverSince(stub, before)).toHaveLength(0);
  });

  it("asks when the index has only fuzzy guesses, and keeps them", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath });
    const before = stub.requestsOf("discover").length;

    const result: FindResult = await colzes.callTool("find_subjects", { query: "fisca" });

    expect(discoverSince(stub, before).length).toBeGreaterThanOrEqual(1);
    expect(result.subjects.length).toBeGreaterThan(0);
    expect(result.subjects.every((s) => s.match === "fuzzy")).toBe(true);
    expect(result.note).toMatch(/UPCommons/);
  });

  it("respects the school filter for what it adds", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath });

    const result: FindResult = await colzes.callTool("find_subjects", { query: "programacio 1", school: "informàtica" });

    expect(result.subjects.map(label)).toEqual(["live: ALGORÍSMIA I PROGRAMACIÓ 1 - 270204"]);
  });

  it("gives the local result and a note when UPCommons can't be reached", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath });
    stub.failNext(20, 503);

    const raw = await colzes.callToolRaw("find_subjects", { query: "programacio 1" });

    expect(raw.isError).toBeFalsy();
    const result = raw.structuredContent as FindResult;
    expect(result.subjects).toEqual([]);
    expect(result.note).toMatch(/could not reach UPCommons/i);
  });

  it("gives up quickly on a slow UPCommons", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath, liveLookup: { timeoutMs: 200 } });
    stub.delayNext(5, 5_000);

    const started = performance.now();
    const result: FindResult = await colzes.callTool("find_subjects", { query: "programacio 1" });

    expect(performance.now() - started).toBeLessThan(2_000);
    expect(result.subjects).toEqual([]);
    expect(result.note).toMatch(/could not reach UPCommons/i);
  });

  it("doesn't ask again for the same query within the cooldown", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath });
    const before = stub.requestsOf("discover").length;

    await colzes.callTool("find_subjects", { query: "química orgànica" });
    const firstLookup = discoverSince(stub, before).length;
    expect(firstLookup).toBeGreaterThanOrEqual(1);

    // Same query once folded (case, accents, spaces): served from the index alone.
    const again: FindResult = await colzes.callTool("find_subjects", { query: "  QUIMICA   organica " });
    expect(again.subjects).toEqual([]);
    expect(discoverSince(stub, before)).toHaveLength(firstLookup);
  });

  it("asks again once the cooldown is over", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath, liveLookup: { cooldownMs: 50 } });
    const before = stub.requestsOf("discover").length;

    await colzes.callTool("find_subjects", { query: "química orgànica" });
    const firstLookup = discoverSince(stub, before).length;
    await new Promise((resolve) => setTimeout(resolve, 100));
    await colzes.callTool("find_subjects", { query: "química orgànica" });

    expect(discoverSince(stub, before).length).toBeGreaterThan(firstLookup);
  });

  it("reads at most two pages per lookup", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const colzes = await startColzes({ stub, seedPath, liveLookup: { pageSize: 1 } });
    const before = stub.requestsOf("discover").length;

    await colzes.callTool("find_subjects", { query: "programacio 1" });

    expect(discoverSince(stub, before).length).toBeLessThanOrEqual(2);
  });

  it("doesn't hold back the next top-up when it adds Exams newer than the index's newest", async () => {
    // A FIB Exam accessioned after every ETSEIB Exam in the seed.
    const newFib = withNewId(outsideSeedExams()[0]!, 140, "2026-11-27T09:00:00Z");
    const { stub, seedPath } = await seededWithOutsideExams([newFib]);
    const first = await startColzes({ stub, seedPath });
    expect((await first.callTool("find_subjects", { query: "270204" })).subjects).toMatchObject([{ exam_count: 4 }]);
    const physicsBefore = (await first.callTool("list_exams", { subject_code: "240016" })).exams.length;
    await first.close();

    // An ETSEIB Exam accessioned after the seed was built, but before that FIB one.
    const fisica = recordedExams().find((e) => e.item.metadata["dc.audience.course"]?.[0]?.value === "FÍSICA I - 240016")!;
    stub.addExams([withNewId(fisica, 141, "2026-11-20T09:00:00Z")]);

    const later = await startColzes({ stub, dataDir: first.dataDir });
    expect((await later.callTool("list_exams", { subject_code: "240016" })).exams).toHaveLength(physicsBefore + 1);
  });

  it("doesn't duplicate what it added when the index is rebuilt from a seed that has those Exams", async () => {
    const { stub, seedPath } = await seededWithOutsideExams();
    const first = await startColzes({ stub, seedPath });
    await first.callTool("find_subjects", { query: "270204" });
    await first.close();

    // A newer seed covering every School, loaded by an upgrade that rebuilds the index.
    const { seedPath: allSchools } = await buildSeedFrom(stub, { scope: { label: "UPC", scopes: [{ id: EXAMS_COMMUNITY }] } });
    simulateOlderStore(first.dataDir);
    const later = await startColzes({ stub, dataDir: first.dataDir, seedPath: allSchools });

    const result: FindResult = await later.callTool("find_subjects", { query: "270204" });
    expect(result.subjects).toMatchObject([{ code: "270204", exam_count: 3, match: "code" }]);
  });
});

/** A copy of a recorded Exam under a new id, accessioned at `accessioned`. */
function withNewId(exam: StubExam, n: number, accessioned: string): StubExam {
  const copy = structuredClone(exam);
  const uuid = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  Object.assign(copy.item, { uuid, id: uuid, handle: `2117/99999${n}`, name: `New Exam ${n}` });
  copy.item.metadata["dc.title"] = [{ value: `New Exam ${n} (Examen final)`, language: null }];
  copy.item.metadata["dc.date.accessioned"] = [{ value: accessioned, language: null }];
  return copy;
}
