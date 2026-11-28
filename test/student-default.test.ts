import { describe, expect, it } from "vitest";
import { EXAMS_COMMUNITY, olderElectrotecniaExams, outsideSeedExams, recordedExams, similarNameExams } from "./fixtures/upcommons/index.js";
import { sharedEntries } from "./support/file-modes.js";
import {
  buildSeedFrom,
  ETSEIB_SCOPE,
  runLogout,
  simulateOlderStore,
  startColzes,
  useUpcommonsStub,
  type ColzesTestClient,
} from "./support/harness.js";

/** Ticket 15: the student's School and Degree Plan become the default after the first use. */

const ETSEIB = "Escola Tècnica Superior d'Enginyeria Industrial de Barcelona";
const FIB = "Facultat d'Informàtica de Barcelona";
const GETI_2010 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2010)";
const GETI_2022 = "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)";
const DADES = "GRAU EN CIÈNCIA I ENGINYERIA DE DADES (Pla 2017)";
const ALL = { label: "UPC", scopes: [{ id: EXAMS_COMMUNITY }] };

/** Every recorded Exam, near-identical names included, in one all-Schools index. */
async function upc({ scope = ALL } = {}) {
  const stub = await useUpcommonsStub({
    exams: [...recordedExams(), ...similarNameExams(), ...olderElectrotecniaExams(), ...outsideSeedExams().map((e) => ({ ...e, scopes: [EXAMS_COMMUNITY] }))],
  });
  const { seedPath } = await buildSeedFrom(stub, { scope });
  return { stub, seedPath };
}

async function started() {
  const { stub, seedPath } = await upc();
  return { stub, seedPath, colzes: await startColzes({ stub, seedPath }) };
}

const geti = (c: ColzesTestClient) => c.callTool("set_default", { school: "ETSEIB", degree_plan: GETI_2022 });
const stored = async (c: ColzesTestClient) => (await c.callTool("status")).default;
const codes = (r: { subjects: { code: string }[] }) => r.subjects.map((s) => s.code);

async function prompt(c: ColzesTestClient, subject = "física i") {
  const { messages } = await c.client.getPrompt({ name: "practice_exam", arguments: { subject } });
  return (messages[0]!.content as { text: string }).text;
}

describe("the first use sets the default", () => {
  it("stores nothing from searching, listing or picking the prompt, and tells the agent what to do", async () => {
    const { colzes } = await started();
    const found = await colzes.callTool("find_subjects", { query: "240016" });
    expect(found.default).toMatchObject({ applied: false, school: null, note: expect.stringMatching(/set_default/) });
    await colzes.callTool("list_exams", { subject_code: "240016" });
    await prompt(colzes);
    expect(await stored(colzes)).toMatchObject({ state: "unset", school: null, degree_plan: null });
  });

  it("takes both from a chosen Subject that has exactly one of each", async () => {
    const { colzes } = await started();
    const result = await colzes.callTool("set_default", { subject_code: "240016" });
    expect(result).toMatchObject({ saved: true, default: { state: "set", school: ETSEIB, degree_plan: GETI_2022 } });
  });

  it("refuses a shared Subject, giving the options to ask about once", async () => {
    const { colzes } = await started();
    const shared = await colzes.callTool("set_default", { subject_code: "240011" });
    expect(shared.saved).toBe(false);
    expect(shared.school_options).toBeUndefined();
    expect(shared.degree_plan_options).toEqual(expect.arrayContaining([GETI_2010, GETI_2022]));
    expect(await stored(colzes)).toMatchObject({ state: "unset" });

    // Several Schools too.
    const fluids = await colzes.callTool("set_default", { subject_code: "230487" });
    expect(fluids.school_options).toHaveLength(3);
    expect(fluids.degree_plan_options).toHaveLength(3);

    // The student answers.
    const answered = await colzes.callTool("set_default", { subject_code: "240011", degree_plan: GETI_2022 });
    expect(answered).toMatchObject({ saved: true, default: { school: ETSEIB, degree_plan: GETI_2022 } });
  });

  it("refuses names that are unclear, unknown, or not taught together", async () => {
    const { colzes } = await started();
    const acronym = await colzes.callTool("set_default", { school: "ETSEIB", degree_plan: "GETI" });
    expect(acronym).toMatchObject({ saved: false, degree_plan_options: [GETI_2010, GETI_2022] });
    const school = await colzes.callTool("set_default", { school: "Harvard", degree_plan: GETI_2022 });
    expect(school.saved).toBe(false);
    expect(school.school_options).toEqual(expect.arrayContaining([ETSEIB, FIB]));
    const pair = await colzes.callTool("set_default", { school: "FIB", degree_plan: GETI_2022 });
    expect(pair).toMatchObject({ saved: false, degree_plan_options: [DADES] });
    const mixed = await colzes.callTool("set_default", { subject_code: "240016", school: "FIB" });
    expect(mixed).toMatchObject({ saved: false, degree_plan_options: [DADES] });
    for (const args of [{}, { subject_code: "999999" }, { clear: true, school: "FIB" }, { school: "FIB" }]) {
      expect((await colzes.callTool("set_default", args)).saved).toBe(false);
    }
    expect(await stored(colzes)).toMatchObject({ state: "unset" });
  });
});

describe("later uses apply the default", () => {
  it("resolves ambiguous names to the student's Subject, after a restart and in another running client", async () => {
    const { stub, colzes: first } = await started();
    const other = await startColzes({ stub, dataDir: first.dataDir });
    expect(codes(await first.callTool("find_subjects", { query: "física i" }))).toEqual(expect.arrayContaining(["240016", "21763"]));
    await geti(first);

    const result = await other.callTool("find_subjects", { query: "física i" });
    expect(codes(result)).toEqual(["240016"]);
    expect(result.default).toMatchObject({ applied: true, school: ETSEIB, degree_plan: GETI_2022 });
    expect(result.default.note).toMatch(/other Subjects match outside it/);
    await first.close();
    await other.close();

    const later = await startColzes({ stub, dataDir: first.dataDir });
    expect(codes(await later.callTool("find_subjects", { query: "física i" }))).toEqual(["240016"]);
    expect(await stored(later)).toMatchObject({ state: "set", school: ETSEIB, degree_plan: GETI_2022 });
  });

  it("lists the default School's Degree Plans, unless asked otherwise", async () => {
    const { colzes } = await started();
    await geti(colzes);
    const names = async (args = {}) => (await colzes.callTool("list_degree_plans", args)).degree_plans.map((p: { name: string }) => p.name);
    expect(await names()).toContain(GETI_2022);
    expect(await names()).not.toContain(DADES);
    expect((await colzes.callTool("list_degree_plans")).note).toContain(ETSEIB);
    expect(await names({ use_default: false })).toEqual(expect.arrayContaining([GETI_2022, DADES]));
    expect(await names({ school: "FIB" })).toEqual([DADES]);
  });

  it("lets an explicit school, degree_plan or use_default: false win for that call only", async () => {
    const { colzes } = await started();
    await geti(colzes);
    const school = await colzes.callTool("find_subjects", { query: "programació 1", school: "FIB" });
    expect(codes(school)).toEqual(["270204"]);
    expect(school.default).toBeUndefined();
    const plan = await colzes.callTool("find_subjects", { query: "física i", degree_plan: "ENGINYERIA QUÍMICA (Pla 1996)" });
    expect(codes(plan)).toContain("21763");
    expect(codes(await colzes.callTool("find_subjects", { query: "física i", use_default: false }))).toEqual(
      expect.arrayContaining(["240016", "21763"]),
    );
    expect(await stored(colzes)).toMatchObject({ school: ETSEIB, degree_plan: GETI_2022 });
    expect(codes(await colzes.callTool("find_subjects", { query: "física i" }))).toEqual(["240016"]);
  });

  it("searches every School, and says so, when nothing matches under the default", async () => {
    const { stub, colzes } = await started();
    await geti(colzes);
    const before = stub.requestsOf("discover").length;
    const result = await colzes.callTool("find_subjects", { query: "programació 1" });
    expect(codes(result)).toEqual(expect.arrayContaining(["340371", "270204"]));
    expect(result.default).toMatchObject({ applied: false, note: expect.stringMatching(/every School/) });
    expect(stub.requestsOf("discover")).toHaveLength(before);
  });

  it("doesn't let a chance fragment under the default hide a surer match elsewhere", async () => {
    const { colzes } = await started();
    await geti(colzes);
    // "ad" is inside ESTADÍSTICA (GETI), and starts ADAS (another Degree Plan).
    const result = await colzes.callTool("find_subjects", { query: "ad" });
    expect(codes(result)[0]).toBe("240274");
    expect(result.default.applied).toBe(false);
  });

  it("always finds an exact code", async () => {
    const { colzes } = await started();
    await geti(colzes);
    const result = await colzes.callTool("find_subjects", { query: "270204" });
    expect(codes(result)[0]).toBe("270204");
    expect(result.default).toMatchObject({ applied: false, note: expect.stringMatching(/exact code/) });
    expect((await colzes.callTool("list_exams", { subject_code: "270204" })).exams).toHaveLength(3);
  });

  it("keeps the live lookup, without sending the default to UPCommons", async () => {
    const { stub, seedPath } = await upc({ scope: ETSEIB_SCOPE });
    const colzes = await startColzes({ stub, seedPath });
    await geti(colzes);
    const before = stub.requestsOf("discover").length;
    const result = await colzes.callTool("find_subjects", { query: "programació 1" });
    expect(result.subjects.map((s: { match: string }) => s.match)).toEqual(["live", "live"]);
    expect(result.default.applied).toBe(false);
    expect(result.note).toMatch(/UPCommons/);
    const sent = stub.requestsOf("discover").slice(before);
    expect(sent.length).toBeGreaterThan(0);
    for (const r of sent) expect([...r.query.values()].join(" ")).not.toMatch(/ETSEIB|Industrial|GETI/i);
  });
});

describe("changing, clearing and keeping the default", () => {
  it("isn't changed by a later Subject, only by naming both", async () => {
    const { colzes } = await started();
    await geti(colzes);
    for (const args of [{ subject_code: "270204" }, { subject_code: "270204", school: "FIB" }, { degree_plan: DADES }]) {
      expect((await colzes.callTool("set_default", args)).saved).toBe(false);
    }
    expect(await stored(colzes)).toMatchObject({ school: ETSEIB, degree_plan: GETI_2022 });

    const changed = await colzes.callTool("set_default", { school: "FIB", degree_plan: "ciència i enginyeria de dades" });
    expect(changed).toMatchObject({ saved: true, default: { school: FIB, degree_plan: DADES } });
    expect((await colzes.callTool("find_subjects", { query: "programació 1" })).default.applied).toBe(true);
  });

  it("clears it for good: no filter, no more asking, until the student sets one", async () => {
    const { stub, colzes } = await started();
    await geti(colzes);
    expect(await colzes.callTool("set_default", { clear: true })).toMatchObject({ saved: true, default: { state: "cleared", school: null } });
    await colzes.close();

    const later = await startColzes({ stub, dataDir: colzes.dataDir });
    const result = await later.callTool("find_subjects", { query: "física i" });
    expect(codes(result)).toContain("21763");
    expect(result.default).toBeUndefined();
    expect(await prompt(later)).not.toMatch(/set_default/);
    expect((await later.callTool("set_default", { subject_code: "240016" })).saved).toBe(false);
    expect((await geti(later)).saved).toBe(true);
  });

  it("survives a schema upgrade, and logout, in a private data dir", async () => {
    const { stub, seedPath, colzes } = await started();
    await geti(colzes);
    await colzes.close();
    simulateOlderStore(colzes.dataDir);
    await runLogout(stub, colzes.dataDir);
    const later = await startColzes({ stub, seedPath, dataDir: colzes.dataDir, sessionToken: stub.issueToken() });
    expect(await stored(later)).toMatchObject({ school: ETSEIB, degree_plan: GETI_2022 });
    if (process.platform !== "win32") expect(sharedEntries(later.dataDir)).toEqual([]);
    await later.close();
    expect(await runLogout(stub, colzes.dataDir)).toMatchObject({ outcome: "logged_out" });
    expect(await stored(await startColzes({ stub, dataDir: colzes.dataDir }))).toMatchObject({ state: "set" });
  });

  it("survives a seed rebuild, and ignores names the new index no longer has, saying so", async () => {
    const { stub, seedPath, colzes } = await started();
    await colzes.callTool("set_default", { subject_code: "270204" });
    await colzes.close();
    const { seedPath: etseibOnly } = await buildSeedFrom(stub, { scope: ETSEIB_SCOPE });

    const without = await startColzes({ stub, seedPath: etseibOnly, dataDir: colzes.dataDir });
    expect((await without.callToolRaw("list_exams", { subject_code: "270204" })).isError).toBe(true);
    expect((await stored(without)).message).toMatch(/no longer in the index/);
    const result = await without.callTool("find_subjects", { query: "física i" });
    expect(codes(result)).toContain("240016");
    expect(result.default).toMatchObject({ applied: false, note: expect.stringMatching(/no longer in the index/) });
    expect((await without.callTool("list_degree_plans")).degree_plans.length).toBeGreaterThan(1);
    await without.close();

    // Back in the index: it applies again.
    const back = await startColzes({ stub, seedPath, dataDir: colzes.dataDir });
    expect((await back.callTool("find_subjects", { query: "programació 1" })).default).toMatchObject({ applied: true, school: FIB });
  });
});

describe("practice_exam prompt", () => {
  it("on first use gets the default stored, asking at most once", async () => {
    const { colzes } = await started();
    const text = await prompt(colzes);
    expect(text).toMatch(/in that same question/);
    expect(text).toMatch(/call set_default once/);
  });

  it("then asks nothing the default settles", async () => {
    const { colzes } = await started();
    await geti(colzes);
    const text = await prompt(colzes);
    expect(text).toContain(`School ${ETSEIB}, Degree Plan ${GETI_2022}`);
    expect(text).toMatch(/don't ask about my School, degree or older plans' codes/);
    expect(text).not.toMatch(/set_default|whether to include older/);
  });
});
