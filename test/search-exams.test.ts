import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OPEN_WITH_TEXT, OPEN_WITHOUT_TEXT } from "./fixtures/upcommons/contents.js";
import { recordedExams, type StubExam } from "./fixtures/upcommons/index.js";
import { buildSeedFrom, startColzes, useUpcommonsStub, type ColzesTestClient } from "./support/harness.js";
import type { TrafficCategory, UpcommonsStub } from "./support/upcommons-stub.js";

interface Hit {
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
  subject: { code: string; name: string } | null;
  snippet: string;
  matched_in: ("title" | "text")[];
}

interface SearchResult {
  exams: Hit[];
  total_matches: number;
  kind_counts: Record<string, number>;
}

async function colzesWithEtseibSeed() {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  const colzes = await startColzes({ stub, seedPath });
  return { stub, colzes, seedPath };
}

const search = (colzes: ColzesTestClient, args: Record<string, unknown>) => colzes.callTool<SearchResult>("search_exams", args);
const ids = (r: { exams: { id: string }[] }) => r.exams.map((e) => e.id).sort();

const CATEGORIES: TrafficCategory[] = ["discover", "content", "auth", "unknown"];
const trafficByCategory = (stub: UpcommonsStub) => Object.fromEntries(CATEGORIES.map((c) => [c, stub.requestsOf(c).length]));

/** The list_exams view of an Exam: what a search hit must carry besides its snippet. */
function withoutSearchFields({ subject: _s, snippet: _n, matched_in: _m, ...exam }: Hit) {
  return exam;
}

describe("search_exams", () => {
  it("is offered to the agent, warning that only downloaded Exams are searched by content and to try each language", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const { tools } = await colzes.client.listTools();
    const tool = tools.find((t) => t.name === "search_exams");
    expect(tool?.inputSchema.required).toEqual(["query"]);
    expect(tool?.description).toMatch(/only Exams already downloaded/i);
    expect(tool?.description).toMatch(/Catalan, Spanish and English/);
  });

  it("finds Exams by a word in their title, across Subjects, ignoring accents and case", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const result = await search(colzes, { query: "REAVALUACIO" });

    expect(result.exams.map((e) => e.title).sort()).toEqual([
      "ELECTROMAGNETISME (Examen de reavaluació)",
      "ELECTROMAGNETISME (Examen reavaluació 2017-2018)",
      "TECNOLOGIA DE MÀQUINES (Examen de reavaluació)",
      "TECNOLOGIA DE MÀQUINES (Examen de reavaluació)",
    ]);
    expect(result.total_matches).toBe(4);
    for (const hit of result.exams) {
      expect(hit.matched_in).toEqual(["title"]);
      expect(hit.snippet).toMatch(/\*\*reavaluació\*\*/);
      expect(hit.kind).toBe("resit");
    }
    expect(result.exams.find((e) => e.title.startsWith("ELECTROMAGNETISME"))?.subject).toEqual({
      code: "240031",
      name: "ELECTROMAGNETISME",
    });
  });

  it("returns the same Exam fields as list_exams", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const { exams: listed } = await colzes.callTool<{ exams: Hit[] }>("list_exams", { subject_code: "240016" });
    const { exams: found } = await search(colzes, { query: "examen", subject_code: "240016" });

    expect(found.map(withoutSearchFields).sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [...listed].sort((a, b) => a.id.localeCompare(b.id)),
    );
    for (const hit of found) expect(hit.subject).toEqual({ code: "240016", name: "FÍSICA I" });
  });

  it("accepts list_exams' filters: year range, kind and language", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const filterSets: Record<string, unknown>[] = [
      { year_from: 2025 },
      { year_to: 2024 },
      { year_from: 2024, year_to: 2024, kind: "partial" },
      { kind: "final" },
      { language: "cat" },
      { language: "català", kind: "final" },
      { language: "eng" },
    ];
    for (const filters of filterSets) {
      const listed = await colzes.callTool("list_exams", { subject_code: "240016", ...filters });
      const found = await search(colzes, { query: "examen", subject_code: "240016", ...filters });
      expect(ids(found), JSON.stringify(filters)).toEqual(ids(listed));
      expect(found.kind_counts, JSON.stringify(filters)).toEqual(listed.kind_counts);
    }
  });

  it("filters by language and kind across every Subject when no Subject is given", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const found = await search(colzes, { query: "examen", language: "spa", kind: "partial" });
    // ESTADÍSTICA is tagged both cat and spa; its "Exàmen" matches "examen".
    expect(found.exams.map((e) => e.title).sort()).toEqual([
      "ESTADÍSTICA (Exàmen parcial 2n quadrimestre)",
      "MATERIALS (Examen parcial 2n quadrimestre)",
    ]);
  });

  it("requires every word of the query, and accepts a trailing * as a prefix", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    expect((await search(colzes, { query: "examen final 2n" })).exams.map((e) => e.title).sort()).toEqual([
      "FÍSICA FONAMENTAL I (Examen final 2n quadrimestre)",
      "FÍSICA I (Examen final, 2n quadrimestre)",
    ]);
    expect((await search(colzes, { query: "reaval*" })).total_matches).toBe(4);
    expect((await search(colzes, { query: "reaval" })).total_matches).toBe(0);
  });

  it("treats the query as plain words, not search syntax", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    for (const query of ['"examen', "examen OR final", "NOT examen", "examen AND (final", "title:examen", "examen - final"]) {
      const result = await colzes.callToolRaw("search_exams", { query });
      expect(result.isError, query).toBeFalsy();
    }
    // "OR" is a word like any other: no title contains it.
    expect((await search(colzes, { query: "examen OR final" })).total_matches).toBe(0);
  });

  it("searches the text of Exams once they are downloaded, with a snippet in the original wording", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    expect((await search(colzes, { query: "cinematica" })).exams).toEqual([]);

    await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });

    const { exams } = await search(colzes, { query: "cinematica" });
    expect(exams).toHaveLength(1);
    expect(exams[0]).toMatchObject({ id: OPEN_WITHOUT_TEXT, cached: true, matched_in: ["text"] });
    expect(exams[0]!.snippet).toContain("Problema 1 (**cinemàtica**): un cos cau des de 20 m.");
  });

  it("finds words of UPCommons' own text too, whatever accents the query uses", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });

    for (const query of ["constant elastica", "ELÀSTICA molla", "calcul d'incerteses", "elast*"]) {
      const { exams } = await search(colzes, { query });
      expect(exams.map((e) => e.id), query).toEqual([OPEN_WITH_TEXT]);
    }
    const { exams } = await search(colzes, { query: "elastica" });
    expect(exams[0]!.snippet).toContain("la constant **elàstica** d'una molla");
    // Words from different Exams don't combine.
    expect((await search(colzes, { query: "molla cinematica" })).exams).toEqual([]);
  });

  it("marks where an Exam matched when both its title and text contain the words", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });
    const { exams } = await search(colzes, { query: "final quadrimestre", subject_code: "240016" });
    const hit = exams.find((e) => e.id === OPEN_WITHOUT_TEXT)!;
    expect(hit.matched_in).toEqual(["title", "text"]);
    expect(hit.snippet).toMatch(/\*\*final\*\*, 2n \*\*quadrimestre\*\*/);
  });

  it("never contacts UPCommons", async () => {
    const { stub, colzes } = await colzesWithEtseibSeed();
    await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    const before = trafficByCategory(stub);

    await search(colzes, { query: "examen" });
    await search(colzes, { query: "molla", subject_code: "240016", kind: "final", language: "cat", year_from: 2020 });
    await colzes.callToolRaw("search_exams", { query: "examen", subject_code: "999999" });

    expect(trafficByCategory(stub)).toEqual(before);
  });

  it("explains an unknown Subject code or a query with no words", async () => {
    const { colzes } = await colzesWithEtseibSeed();
    const unknown = await colzes.callToolRaw("search_exams", { query: "examen", subject_code: "999999" });
    expect(unknown.isError).toBe(true);
    expect(JSON.stringify(unknown.content)).toMatch(/find_subjects/);

    const empty = await colzes.callToolRaw("search_exams", { query: " *·- " });
    expect(empty.isError).toBe(true);
    expect(JSON.stringify(empty.content)).toMatch(/at least one word/);
  });
});

describe("search_exams stays in step with the index", () => {
  it("keeps downloaded text searchable across restarts", async () => {
    const { stub, colzes } = await colzesWithEtseibSeed();
    await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });
    await colzes.close();

    const later = await startColzes({ stub, dataDir: colzes.dataDir });
    expect(ids(await search(later, { query: "cinematica" }))).toEqual([OPEN_WITHOUT_TEXT]);
  });

  it("finds Exams the start-up top-up added", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const first = await startColzes({ stub, seedPath });
    await first.close();

    stub.addExams([publishedLater("TERMODINÀMICA APLICADA (Examen final)")]);
    const later = await startColzes({ stub, dataDir: first.dataDir });

    const { exams } = await search(later, { query: "termodinamica" });
    expect(exams.map((e) => e.title)).toEqual(["TERMODINÀMICA APLICADA (Examen final)"]);
  });

  it("keeps downloaded text searchable when a newer Colzes rebuilds the index from the seed", async () => {
    const { stub, colzes, seedPath } = await colzesWithEtseibSeed();
    await colzes.callTool("get_exam", { exam_id: OPEN_WITHOUT_TEXT });
    await colzes.close();
    // Simulate a store written by an older Colzes: a different schema version makes the
    // next start drop and rebuild the metadata tables from the seed.
    const db = new DatabaseSync(join(colzes.dataDir, "colzes.sqlite"));
    db.exec("PRAGMA user_version = 1");
    db.close();

    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    expect(ids(await search(later, { query: "cinematica" }))).toEqual([OPEN_WITHOUT_TEXT]);
    expect((await search(later, { query: "reavaluacio" })).total_matches).toBe(4);
  });
});

/** A recorded FÍSICA I Exam re-published later under a new id and title. */
function publishedLater(title: string): StubExam {
  const base = recordedExams().find((e) => e.item.metadata["dc.audience.course"]?.[0]?.value === "FÍSICA I - 240016")!;
  const item = structuredClone(base.item);
  const uuid = "00000000-0000-4000-8000-000000000801";
  const set = (field: string, value: string) => (item.metadata[field] = [{ value, language: null }]);
  Object.assign(item, { uuid, id: uuid, handle: "2117/999801", name: title });
  set("dc.title", title);
  set("dc.identifier.uri", "https://hdl.handle.net/2117/999801");
  set("dc.date.accessioned", "2026-11-25T09:00:00Z");
  set("dc.date.issued", "2026-11-20");
  return { scopes: base.scopes, item };
}
