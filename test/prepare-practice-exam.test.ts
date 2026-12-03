import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ExamReader } from "../src/exams/reader.js";
import { syncSubject } from "../src/exams/sync.js";
import { LiveLookup } from "../src/live-lookup.js";
import { Session } from "../src/session/session.js";
import { writeSessionToken } from "../src/session/token-file.js";
import { Store } from "../src/store/store.js";
import type { RequestOptions, UpcommonsClient } from "../src/upcommons/client.js";
import {
  FISICA_I,
  FISICA_I_OPEN,
  FISICA_I_RESTRICTED,
  OPEN_WITHOUT_TEXT,
  OPEN_WITH_TEXT,
  withContentForEveryExam,
  withExamTexts,
  type StubBundle,
  type StubContents,
} from "./fixtures/upcommons/contents.js";
import {
  olderElectrotecniaExams,
  outsideSeedExams,
  recordedExams,
  type StubExam,
} from "./fixtures/upcommons/index.js";
import { syntheticPdf } from "./fixtures/upcommons/synthetic-pdf.js";
import {
  buildSeedFrom,
  startColzes,
  useTempDir,
  useUpcommonsStub,
} from "./support/harness.js";

const FISICA_I_ALL = [...FISICA_I_OPEN, ...FISICA_I_RESTRICTED];
const FISICA_I_PARTIAL_1 = "1cc3f069-dc0b-4a03-b102-ae3ce960666d";
const FISICA_I_PARTIAL_2 = "a6b15356-cc21-483f-a86a-539a0c5d5f3a";

const ELECTROTECNIA_NEW = "240761";
const ELECTROTECNIA_NEW_EXAM = "1f5c80d5-d15c-4a28-a758-0add9524aed3";
const ELECTROTECNIA_2019 = "5237dd7e-11e9-4dd2-ac02-bdbdcfbcf28a";
const ELECTROTECNIA_2010 = "1de807f7-7be1-4822-a6e6-9e4592cb4bc3";

const COVER_ONLY_TEXT = [
  "UPCommons. Portal del coneixement obert de la UPC",
  "https://upcommons.upc.edu/handle/2117/123456",
  "Universitat Politècnica de Catalunya. BarcelonaTech",
  "Aquest document està protegit per drets d'autor i accessible només dins la comunitat UPC.",
  "Tots els drets reservats. Descarregat per estudiant@estudiantat.upc.edu el 2026-01-10.",
];

function textOnlyBundle(id: string, body: string, restricted = false): StubBundle[] {
  const base = id.slice(0, 8);
  return [
    {
      uuid: `${base}-0000-4000-8000-0000000000e0`,
      name: "ORIGINAL",
      files: [
        {
          uuid: `${base}-0000-4000-8000-0000000000e1`,
          name: "examen.pdf",
          contentType: "application/pdf;charset=UTF-8",
          body: syntheticPdf(["PDF fallback not expected when TEXT exists"]),
          restricted,
        },
      ],
    },
    {
      uuid: `${base}-0000-4000-8000-0000000000e2`,
      name: "TEXT",
      files: [
        {
          uuid: `${base}-0000-4000-8000-0000000000e3`,
          name: "examen.pdf.txt",
          contentType: "text/plain;charset=UTF-8",
          body: Buffer.from(body, "utf8"),
          restricted,
        },
      ],
    },
  ];
}

function cloneExam(base: StubExam, overrides: { uuid: string; title: string; date: string; course?: string; open?: boolean }): StubExam {
  const copy = JSON.parse(JSON.stringify(base)) as StubExam;
  copy.item.uuid = overrides.uuid;
  copy.item.metadata["dc.title"] = [{ value: overrides.title }];
  copy.item.metadata["dc.date.issued"] = [{ value: overrides.date }];
  copy.item.metadata["dc.date.accessioned"] = [{ value: `${overrides.date}T00:00:00Z` }];
  if (overrides.course) copy.item.metadata["dc.audience.course"] = [{ value: overrides.course }];
  if (overrides.open !== undefined) {
    copy.item.metadata["dc.rights.accessRights"] = [{ value: overrides.open ? "info:eu-repo/semantics/openAccess" : "info:eu-repo/semantics/restrictedAccess" }];
  }
  return copy;
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Condition not met within ${timeoutMs} ms`);
}

describe("MCP wiring & server instructions (ticket 06)", () => {
  it("registers prepare_practice_exam, add_practice_exam_solutions, and login with updated instructions", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    const { tools } = await colzes.client.listTools();
    const names = tools.map((t) => t.name);
    expect(names).toContain("prepare_practice_exam");
    expect(names).toContain("add_practice_exam_solutions");
    expect(names).toContain("login");

    const instructions = colzes.client.getInstructions() ?? "";
    expect(instructions).toContain("prepare_practice_exam");
    expect(instructions).toContain("save_practice_exam");
    expect(instructions).toContain("add_practice_exam_solutions");
    expect(instructions).toContain("login");
  });

  it("wires PracticeExamRegistry so save_practice_exam -> add_practice_exam_solutions works end-to-end", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    const saved = await colzes.callTool("save_practice_exam", {
      subject_code: FISICA_I,
      title: "FÍSICA I — Practice Exam",
      language: "ca",
      source_exam_ids: [OPEN_WITH_TEXT],
      questions: [
        {
          title: "Problema 1",
          body: "Determineu la velocitat $v = \\sqrt{2gh}$ per a $h = 20\\,\\text{m}$.",
          source_indices: [1],
        },
      ],
    });

    expect(saved.exam_handle).toEqual(expect.any(String));
    const initialHtml = readFileSync(saved.path, "utf8");
    expect(initialHtml).toContain("cz-ondemand");
    expect(initialHtml).not.toContain('class="cz-solutions"');

    const updated = await colzes.callTool("add_practice_exam_solutions", {
      exam_handle: saved.exam_handle,
      solutions: [
        {
          question_number: 1,
          solution: "Aplicant conservació de l'energia: $$v = \\sqrt{2 \\cdot 9.81 \\cdot 20} \\approx 19.8\\,\\text{m/s}.$$",
        },
      ],
    });

    expect(updated.updated_questions).toBe(1);
    expect(updated.path).toBe(saved.path);
    const finalHtml = readFileSync(saved.path, "utf8");
    expect(finalHtml).toContain('class="cz-solutions"');
    expect(finalHtml).toContain("19.8");
  });

  it("wires the login tool to refresh the live Session and unlock restricted Exams", async () => {
    const stub = await useUpcommonsStub({
      contents: withContentForEveryExam(FISICA_I_ALL, FISICA_I_OPEN),
    });
    const { seedPath } = await buildSeedFrom(stub);
    const dataDir = useTempDir("colzes-login-wired-");

    const colzes = await startColzes({
      stub,
      seedPath,
      dataDir,
      login: async () => {
        const token = stub.issueToken();
        writeSessionToken(dataDir, token);
        return {
          logged_in: true,
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          message: "Signed in to UPCommons.",
        };
      },
    });

    const before = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "partial",
    });
    expect(before.status).toBe("needs_login");
    expect(stub.requestsOf("content")).toHaveLength(0);

    const loginRes = await colzes.callTool("login", {});
    expect(loginRes.logged_in).toBe(true);
    expect(loginRes.already_logged_in).toBe(false);

    const after = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "partial",
      max_exams: 2,
    });
    expect(after.status).toBe("ready");
    expect(after.exams.map((e: any) => e.exam_id).sort()).toEqual([FISICA_I_PARTIAL_1, FISICA_I_PARTIAL_2].sort());
  });

  it("respects topUpMinAgeMs in createColzes (skips fresh index when > 0, runs when 0)", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const dataDir = useTempDir("colzes-topup-age-");

    // First run populates last_sync_at.
    const first = await startColzes({ stub, seedPath, dataDir });
    const discoverAfterFirst = stub.requestsOf("discover").length;
    await first.close();

    // Second run with 6 h throttle skips UPCommons discover entirely.
    const second = await startColzes({ stub, seedPath, dataDir, topUpMinAgeMs: 6 * 60 * 60_000 });
    expect(stub.requestsOf("discover").length).toBe(discoverAfterFirst);
    const status = await second.callTool("status");
    expect(status.index.top_up.state).toBe("skipped");
    await second.close();

    // Third run with default VITEST minAgeMs (0) hits discover as before.
    const third = await startColzes({ stub, seedPath, dataDir });
    expect(stub.requestsOf("discover").length).toBeGreaterThan(discoverAfterFirst);
    await third.close();
  });
});

describe("prepare_practice_exam", () => {
  it("resolves by code, name, shorthand, and 3-tier default fallback, returning cleaned text and source_exam_ids", async () => {
    const stub = await useUpcommonsStub({
      contents: withContentForEveryExam(FISICA_I_ALL, FISICA_I_OPEN),
    });
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    // Shorthand "F1" resolves cleanly to FÍSICA I (240016).
    const res = await colzes.callTool("prepare_practice_exam", {
      subject: "F1",
      max_exams: 3,
    });

    expect(res.status).toBe("ready");
    expect(res.subject).toMatchObject({ code: FISICA_I, name: "FÍSICA I", exam_count: 8 });
    expect(res.exams).toHaveLength(3);
    expect(res.source_exam_ids).toEqual(res.exams.map((e: any) => e.exam_id));
    expect(new Set(res.source_exam_ids)).toEqual(new Set(FISICA_I_OPEN));
    expect(res.skipped_scanned_ids).toEqual([]);
    expect(res.skipped_wrong_kind_ids).toEqual([]);

    // Set a default School + Degree Plan (GETI 2022) and verify 3-tier fallback works.
    await colzes.callTool("set_default", {
      school: "ETSEIB",
      degree_plan: "GETI 2022",
    });

    // Requesting a Subject only in GETI 2010 (or another plan at ETSEIB) falls back cleanly.
    const resWithDefault = await colzes.callTool("prepare_practice_exam", {
      subject: "FÍSICA I",
      max_exams: 2,
    });
    expect(resWithDefault.status).toBe("ready");
    expect(resWithDefault.subject.code).toBe(FISICA_I);
    expect(resWithDefault.default).toBeDefined();
  });

  it("falls back to liveLookup for Subjects outside the local seed", async () => {
    const seedExams = recordedExams();
    const extraExams = outsideSeedExams();
    const prog1Ids = extraExams
      .filter((e) => e.item.metadata["dc.audience.course"]?.some((c) => c.value.includes("270204")))
      .map((e) => e.item.uuid);

    const stub = await useUpcommonsStub({
      exams: seedExams,
      contents: withExamTexts(
        Object.fromEntries(prog1Ids.map((id, i) => [id, [`Algorísmia i Programació I — Examen ${i + 1}`, "Problema 1: implementeu una funció recursiva en C++ que calculi el màxim comú divisor."]])),
        { open: prog1Ids },
      ),
    });
    const { seedPath } = await buildSeedFrom(stub);
    // Add FIB Subjects to UPCommons after seed build (simulates missing-from-seed).
    stub.addExams(extraExams);

    const colzes = await startColzes({
      stub,
      seedPath,
      sessionToken: stub.issueToken(),
      liveLookup: { timeoutMs: 2000, cooldownMs: 5000 },
    });

    const res = await colzes.callTool("prepare_practice_exam", {
      subject: "Algorísmia i Programació 1",
      max_exams: 2,
    });

    expect(res.status).toBe("ready");
    expect(res.subject.code).toBe("270204");
    expect(res.exams).toHaveLength(2);
    expect(res.note).toMatch(/UPCommons/i);
  });

  it("returns needs_disambiguation with 0 content HTTP for ambiguous, fuzzy-only, and unmatched queries", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    // Ambiguous query: matches FÍSICA I, FÍSICA II, FÍSICA DE FLUIDS.
    const ambiguous = await colzes.callTool("prepare_practice_exam", { subject: "física" });
    expect(ambiguous.status).toBe("needs_disambiguation");
    expect(ambiguous.candidates.length).toBeGreaterThanOrEqual(2);
    expect(ambiguous.message).toMatch(/Multiple Subjects/i);

    // Fuzzy-only query: "electromagnetismee" (1 edit from ELECTROMAGNETISME).
    const fuzzy = await colzes.callTool("prepare_practice_exam", { subject: "electromagnetismee" });
    expect(fuzzy.status).toBe("needs_disambiguation");
    expect(fuzzy.candidates.some((c: any) => c.code === "240031" && c.match === "fuzzy")).toBe(true);
    expect(fuzzy.message).toMatch(/fuzzy|approximate/i);

    // Unmatched query.
    const unmatched = await colzes.callTool("prepare_practice_exam", { subject: "zzz_nonexistent_course" });
    expect(unmatched.status).toBe("needs_disambiguation");
    expect(unmatched.candidates).toEqual([]);

    expect(stub.requestsOf("content")).toHaveLength(0);
  });

  it("checks same-School related_older_codes when < 5 Exams and auto-supplements when primary has <= 1 Exam", async () => {
    const exams = [...recordedExams(), ...olderElectrotecniaExams()];
    const electroIds = [ELECTROTECNIA_NEW_EXAM, ELECTROTECNIA_2019, ELECTROTECNIA_2010];
    const contents: StubContents = {
      [ELECTROTECNIA_NEW_EXAM]: textOnlyBundle(
        ELECTROTECNIA_NEW_EXAM,
        "ELECTROTÈCNIA 240761 (2026) — Problema 1: calculeu la potència activa i reactiva d'un circuit trifàsic equilibrat.",
      ),
      [ELECTROTECNIA_2019]: textOnlyBundle(
        ELECTROTECNIA_2019,
        "ELECTROTÈCNIA 240053 (2019) — Problema 1: determineu el circuit equivalent de Thévenin entre els terminals A i B.",
      ),
      [ELECTROTECNIA_2010]: textOnlyBundle(
        ELECTROTECNIA_2010,
        "ELECTROTÈCNIA 23702 (2010) — Problema 1: calculeu els corrents de malla en règim permanent sinusoidal.",
      ),
    };

    const stub = await useUpcommonsStub({ exams, contents });
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });

    // Primary 240761 has 1 Exam -> reports related_older_codes AND supplements from 240053 and 23702.
    const res = await colzes.callTool("prepare_practice_exam", {
      subject: ELECTROTECNIA_NEW,
      max_exams: 3,
    });

    expect(res.status).toBe("ready");
    expect(res.subject.code).toBe(ELECTROTECNIA_NEW);
    expect(res.related_older_codes.map((r: any) => r.code)).toEqual(["240053", "23702"]);
    expect(res.supplemented_from_older_codes).toEqual(["240053", "23702"]);
    // Primary comes first, then 2019 (240053), then 2010 (23702).
    expect(res.source_exam_ids).toEqual([ELECTROTECNIA_NEW_EXAM, ELECTROTECNIA_2019, ELECTROTECNIA_2010]);
    expect(res.exams.map((e: any) => e.subject_code)).toEqual([ELECTROTECNIA_NEW, "240053", "23702"]);
    expect(res.note).toMatch(/older plan code/i);

    // When primary has 2..4 Exams (< 5 and > 1), it reports related_older_codes WITHOUT supplementing.
    const baseElectro = recordedExams().find((e) => e.item.uuid === ELECTROTECNIA_NEW_EXAM)!;
    const secondNewExam = cloneExam(baseElectro, {
      uuid: "1f5c80d5-1111-4a28-a758-0add9524aed3",
      title: "ELECTROTÈCNIA (Examen final 1r quadrimestre)",
      date: "2026-01-20",
      open: true,
    });
    const stub2 = await useUpcommonsStub({
      exams: [...exams, secondNewExam],
      contents: {
        ...contents,
        [secondNewExam.item.uuid]: textOnlyBundle(
          secondNewExam.item.uuid,
          "ELECTROTÈCNIA 240761 (2026 Final) — Problema 1: calculeu la impedància equivalent del transformador monofàsic.",
        ),
      },
    });
    const { seedPath: seedPath2 } = await buildSeedFrom(stub2);
    const colzes2 = await startColzes({ stub: stub2, seedPath: seedPath2, sessionToken: stub2.issueToken() });

    const res2 = await colzes2.callTool("prepare_practice_exam", {
      subject: ELECTROTECNIA_NEW,
      max_exams: 3,
    });
    expect(res2.status).toBe("ready");
    expect(res2.related_older_codes.map((r: any) => r.code)).toEqual(["240053", "23702"]);
    expect(res2.supplemented_from_older_codes).toBeUndefined();
    expect(res2.exams.every((e: any) => e.subject_code === ELECTROTECNIA_NEW)).toBe(true);
    expect(res2.exams).toHaveLength(2);
    void electroIds;
  });

  it("pre-checks login locally with 0 HTTP and still serves already-cached restricted Exams while logged out", async () => {
    const stub = await useUpcommonsStub({
      contents: withContentForEveryExam(FISICA_I_ALL, FISICA_I_OPEN),
    });
    const { seedPath } = await buildSeedFrom(stub);
    const dataDir = useTempDir("colzes-needs-login-");

    // Logged out: requesting partials of 240016 (both restricted + uncached) returns needs_login with 0 HTTP.
    const loggedOut = await startColzes({ stub, seedPath, dataDir });
    const blocked = await loggedOut.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "partial",
      max_exams: 2,
    });
    expect(blocked.status).toBe("needs_login");
    expect(blocked.subject.code).toBe(FISICA_I);
    expect(blocked.blocked_exam_ids.length).toBeGreaterThanOrEqual(2);
    expect(blocked.message).toMatch(/colzes login|login/i);
    expect(stub.requestsOf("content")).toHaveLength(0);
    await loggedOut.close();

    // Sign in and cache both partials.
    const loggedIn = await startColzes({ stub, seedPath, dataDir, sessionToken: stub.issueToken() });
    const ready = await loggedIn.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "partial",
      max_exams: 2,
    });
    expect(ready.status).toBe("ready");
    expect(ready.exams).toHaveLength(2);
    const contentAfterCache = stub.requestsOf("content").length;
    await loggedIn.close();

    // Remove session token -> logged out again, but cached restricted Exams still work with 0 HTTP!
    const { rmSync } = await import("node:fs");
    const { join } = await import("node:path");
    rmSync(join(dataDir, "session.json"), { force: true });

    const offlineAgain = await startColzes({ stub, seedPath, dataDir });
    const fromCache = await offlineAgain.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "partial",
      max_exams: 2,
    });
    expect(fromCache.status).toBe("ready");
    expect(fromCache.exams).toHaveLength(2);
    expect(stub.requestsOf("content").length).toBe(contentAfterCache);
  });

  it("cleans boilerplate, supports max_chars_per_exam and raw mode (0), and respects topic/cache/solutions ranking", async () => {
    const baseOpen = recordedExams().find((e) => e.item.uuid === OPEN_WITH_TEXT)!;
    const sol1 = cloneExam(baseOpen, {
      uuid: "11111111-1111-4111-8111-111111111111",
      title: "FÍSICA I (Examen final amb solució, 2026)",
      date: "2026-06-01",
      open: true,
    });
    const sol2 = cloneExam(baseOpen, {
      uuid: "22222222-2222-4222-8222-222222222222",
      title: "FÍSICA I (Examen final amb solucions, 2026)",
      date: "2026-05-01",
      open: true,
    });
    const plain1 = cloneExam(baseOpen, {
      uuid: "33333333-3333-4333-8333-333333333333",
      title: "FÍSICA I (Examen final, 2025)",
      date: "2025-12-01",
      open: true,
    });
    const plainTopic = cloneExam(baseOpen, {
      uuid: "44444444-4444-4444-8444-444444444444",
      title: "FÍSICA I (Examen final termodinàmica, 2024)",
      date: "2024-12-01",
      open: true,
    });

    const noisyText = [
      ...COVER_ONLY_TEXT,
      "",
      "FÍSICA I — ETSEIB — Curs 2025-26",
      "Problema 1 (dinàmica del sòlid rígid): Un cilindre massís de massa M i radi R roda sense lliscar per un pla inclinat d'angle theta.",
      "FÍSICA I — ETSEIB — Curs 2025-26",
      "Calculeu l'acceleració del centre de masses i la força de fregament mínima.",
      "FÍSICA I — ETSEIB — Curs 2025-26",
      "FÍSICA I — ETSEIB — Curs 2025-26",
      "Permutació 1",
      "Pregunta A: energia cinètica total del cilindre després de recórrer una distància L sobre el pla inclinat amb acceleració constant.",
      "Detall extra de la permutació 1 per assegurar que supera el llindar mínim de longitud abans de la segona permutació del fitxer.",
      "Permutació 2",
      "Pregunta B: duplicat de la permutació 2 que ha de ser eliminat pel netejador.",
    ].join("\n");

    const exams = [sol1, sol2, plain1, plainTopic];
    const contents: StubContents = {
      [sol1.item.uuid]: textOnlyBundle(sol1.item.uuid, "FÍSICA I — Problema 1 resolt: calculeu el moment d'inèrcia d'una vareta homogènia respecte d'un extrem i la seva velocitat angular."),
      [sol2.item.uuid]: textOnlyBundle(sol2.item.uuid, "FÍSICA I — Problema 2 amb solucions: calculeu el període d'oscil·lació d'un pèndol físic compost per un disc i una barra."),
      [plain1.item.uuid]: textOnlyBundle(plain1.item.uuid, noisyText),
      [plainTopic.item.uuid]: textOnlyBundle(plainTopic.item.uuid, "FÍSICA I — Problema de termodinàmica: un gas ideal monoatòmic realitza un cicle de Carnot entre 600 K i 300 K."),
    };

    const stub = await useUpcommonsStub({ exams, contents });
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    // 1. Default prefer_solutions=false caps includes_solutions at <= 1 (picks sol1 + plain1 + plainTopic, deferring sol2).
    const defaultRes = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      max_exams: 3,
    });
    expect(defaultRes.status).toBe("ready");
    const defaultIds = defaultRes.source_exam_ids as string[];
    expect(defaultIds).toHaveLength(3);
    expect(defaultIds.filter((id) => id === sol1.item.uuid || id === sol2.item.uuid)).toHaveLength(1);
    expect(defaultIds).toContain(plain1.item.uuid);
    expect(defaultIds).toContain(plainTopic.item.uuid);

    // Check cleaning on plain1: cover boilerplate and Permutació 2 stripped!
    const cleanedPlain1 = defaultRes.exams.find((e: any) => e.exam_id === plain1.item.uuid);
    expect(cleanedPlain1.text).not.toContain("UPCommons. Portal del coneixement obert");
    expect(cleanedPlain1.text).not.toContain("Permutació 2");
    expect(cleanedPlain1.text).toContain("cilindre massís");

    // 2. prefer_solutions=true picks both solution Exams first!
    const solRes = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      max_exams: 2,
      prefer_solutions: true,
    });
    expect(solRes.source_exam_ids).toEqual([sol1.item.uuid, sol2.item.uuid]);

    // 3. topics boosts the topic-matching Exam to position 1 even though it's older.
    const topicRes = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      topics: ["termodinàmica"],
      max_exams: 1,
    });
    expect(topicRes.source_exam_ids).toEqual([plainTopic.item.uuid]);

    // 4. max_chars_per_exam caps text with truncated: true; max_chars_per_exam: 0 returns raw text uncleaned.
    const cappedRes = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      topics: ["cilindre"],
      max_exams: 1,
      max_chars_per_exam: 180,
    });
    expect(cappedRes.exams[0].exam_id).toBe(plain1.item.uuid);
    expect(cappedRes.exams[0].truncated).toBe(true);
    expect(cappedRes.exams[0].text.length).toBeLessThanOrEqual(220);

    const rawRes = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      topics: ["cilindre"],
      max_exams: 1,
      max_chars_per_exam: 0,
    });
    expect(rawRes.exams[0].exam_id).toBe(plain1.item.uuid);
    expect(rawRes.exams[0].truncated).toBe(false);
    expect(rawRes.exams[0].text).toContain("UPCommons. Portal del coneixement obert");
    expect(rawRes.exams[0].text).toContain("Permutació 2");
  });

  it("skips cover-only scanned PDFs and post-read wrong-kind Exams, oversampling up to +3 replacements", async () => {
    const baseOpen = recordedExams().find((e) => e.item.uuid === OPEN_WITH_TEXT)!;
    // 7 unknown-kind open Exams newest-first:
    // #1: cover-only scan -> skipped_scanned_ids
    // #2: header reveals "Examen parcial" when "final" was requested -> skipped_wrong_kind_ids
    // #3: valid final
    // #4: cover-only scan -> skipped_scanned_ids
    // #5: valid final
    // #6, #7: valid finals (only #5 is reached for max_exams=2 because 2 + 3 = 5 max attempts!)
    const mk = (n: number, date: string) =>
      cloneExam(baseOpen, {
        uuid: `0000000${n}-0000-4000-8000-00000000000${n}`,
        title: `FÍSICA I (2n quadrimestre, ${date})`, // unknown kind by title
        date,
        open: true,
      });

    const e1Scan = mk(1, "2026-07-07");
    const e2WrongKind = mk(2, "2026-07-06");
    const e3GoodFinal = mk(3, "2026-07-05");
    const e4Scan = mk(4, "2026-07-04");
    const e5GoodFinal = mk(5, "2026-07-03");
    const e6Spare = mk(6, "2026-07-02");
    const e7Spare = mk(7, "2026-07-01");

    const exams = [e1Scan, e2WrongKind, e3GoodFinal, e4Scan, e5GoodFinal, e6Spare, e7Spare];
    const contents: StubContents = {
      [e1Scan.item.uuid]: textOnlyBundle(e1Scan.item.uuid, COVER_ONLY_TEXT.join("\n")),
      [e2WrongKind.item.uuid]: textOnlyBundle(
        e2WrongKind.item.uuid,
        "FÍSICA I\nEXAMEN PARCIAL\nProblema 1: calculeu l'acceleració d'un bloc sobre un pla inclinat amb coeficient de fregament mu = 0.2.",
      ),
      [e3GoodFinal.item.uuid]: textOnlyBundle(
        e3GoodFinal.item.uuid,
        "FÍSICA I\nEXAMEN FINAL\nProblema 1: determineu la freqüència pròpia del sistema massa-molla i la velocitat màxima en passar pel punt d'equilibri.",
      ),
      [e4Scan.item.uuid]: textOnlyBundle(e4Scan.item.uuid, COVER_ONLY_TEXT.join("\n")),
      [e5GoodFinal.item.uuid]: textOnlyBundle(
        e5GoodFinal.item.uuid,
        "FÍSICA I\nEXAMEN FINAL\nProblema 1: un sòlid rígid pivota al voltant d'un eix horitzontal fix; calculeu la reacció al suport en l'instant inicial.",
      ),
      [e6Spare.item.uuid]: textOnlyBundle(
        e6Spare.item.uuid,
        "FÍSICA I\nEXAMEN FINAL\nProblema 1: exercici de reserva que no s'hauria de llegir quan ja tenim 2 exàmens vàlids.",
      ),
      [e7Spare.item.uuid]: textOnlyBundle(
        e7Spare.item.uuid,
        "FÍSICA I\nEXAMEN FINAL\nProblema 1: segon exercici de reserva.",
      ),
    };

    const stub = await useUpcommonsStub({ exams, contents });
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    const res = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "final",
      max_exams: 2,
    });

    expect(res.status).toBe("ready");
    expect(res.source_exam_ids).toEqual([e3GoodFinal.item.uuid, e5GoodFinal.item.uuid]);
    expect(res.skipped_scanned_ids).toEqual([e1Scan.item.uuid, e4Scan.item.uuid]);
    expect(res.skipped_wrong_kind_ids).toEqual([e2WrongKind.item.uuid]);
    expect(res.exams.every((e: any) => e.kind === "final")).toBe(true);

    // Also verify oversampling stops at target + 3 even if all 4 attempts are scans (never reads #5).
    const allScansContents: StubContents = Object.fromEntries(
      exams.map((e) => [e.item.uuid, textOnlyBundle(e.item.uuid, COVER_ONLY_TEXT.join("\n"))]),
    );
    const stubScans = await useUpcommonsStub({ exams, contents: allScansContents });
    const { seedPath: seedScans } = await buildSeedFrom(stubScans);
    const colzesScans = await startColzes({ stub: stubScans, seedPath: seedScans });

    const scanRes = await colzesScans.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      max_exams: 1,
    });
    expect(scanRes.status).toBe("ready");
    expect(scanRes.exams).toEqual([]);
    // target (1) + MAX_REPLACEMENTS (3) = 4 attempts max!
    expect(scanRes.skipped_scanned_ids).toHaveLength(4);
  });

  it("reads Exams concurrently on the interactive fast lane (~250 ms pacing, faster than 500 ms background)", async () => {
    const stub = await useUpcommonsStub({
      contents: withContentForEveryExam(FISICA_I_ALL, FISICA_I_OPEN),
    });
    const { seedPath } = await buildSeedFrom(stub);
    // Real PoliteHttp production intervals (500 ms background, 250 ms interactive, concurrency 2).
    const colzes = await startColzes({
      stub,
      seedPath,
      client: { minIntervalMs: 500, interactiveIntervalMs: 250, interactiveConcurrency: 2 },
    });

    const res = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      max_exams: 3,
    });
    expect(res.status).toBe("ready");
    expect(res.exams).toHaveLength(3);

    const contentReqs = stub.requestsOf("content");
    expect(contentReqs.length).toBeGreaterThanOrEqual(4);
    const gaps = contentReqs.slice(1).map((r, i) => r.at - contentReqs[i]!.at);
    // Respects 250 ms interactive politeness floor, while faster than 500 ms background lane.
    for (const gap of gaps) expect(gap).toBeGreaterThanOrEqual(235);
    expect(Math.min(...gaps)).toBeLessThan(450);
  });
});

describe("speculative TEXT-only prefetch hooks & post-login prefetch", () => {
  it("list_exams prefetches top newest uncached TEXT-only Exams (never PDF-only)", async () => {
    const stub = await useUpcommonsStub(); // OPEN_WITH_TEXT has TEXT; OPEN_WITHOUT_TEXT is PDF-only!
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath, prefetch: true });

    const listed = await colzes.callTool("list_exams", { subject_code: FISICA_I });
    expect(listed.exams.length).toBe(8);

    // Wait for background prefetch to cache OPEN_WITH_TEXT.
    await waitUntil(() =>
      stub.requestsOf("content").some((r) => r.path.includes("c00bf8e5-3b17-4d86-af70-ee017580d4d3")),
    );
    // Give any trailing microtasks a moment, then verify OPEN_WITH_TEXT is cached while OPEN_WITHOUT_TEXT's PDF was NOT downloaded.
    await new Promise((r) => setTimeout(r, 60));

    const contentPaths = stub.requestsOf("content").map((r) => r.path);
    expect(contentPaths.some((p) => p.includes("0f6c1a2e-0000-4000-8000-000000000011"))).toBe(false);

    const listedAfter = await colzes.callTool("list_exams", { subject_code: FISICA_I });
    const withText = listedAfter.exams.find((e: any) => e.id === OPEN_WITH_TEXT);
    const withoutText = listedAfter.exams.find((e: any) => e.id === OPEN_WITHOUT_TEXT);
    expect(withText.cached).toBe(true);
    expect(withoutText.cached).toBe(false);
  });

  it("single-match find_subjects prefetches top 3 uncached TEXT-only, while multi-match does not", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath, prefetch: true });

    // Multi-match: "física" matches FÍSICA I, FÍSICA II, FÍSICA DE FLUIDS -> no prefetch!
    const multi = await colzes.callTool("find_subjects", { query: "física" });
    expect(multi.subjects.length).toBeGreaterThan(1);
    await new Promise((r) => setTimeout(r, 60));
    expect(stub.requestsOf("content")).toHaveLength(0);

    // Single-match: "240016" -> prefetches top 3 newest uncached (TEXT-only, caching OPEN_WITH_TEXT).
    const single = await colzes.callTool("find_subjects", { query: FISICA_I });
    expect(single.subjects).toHaveLength(1);

    await waitUntil(() =>
      stub.requestsOf("content").some((r) => r.path.includes("c00bf8e5-3b17-4d86-af70-ee017580d4d3")),
    );
    // Wait until list_exams confirms OPEN_WITH_TEXT is saved in SQLite (and OPEN_WITHOUT_TEXT was not downloaded as PDF).
    const deadline = Date.now() + 2000;
    let cached = false;
    while (Date.now() < deadline) {
      const list = await colzes.callTool("list_exams", { subject_code: FISICA_I });
      const row = list.exams.find((e: any) => e.id === OPEN_WITH_TEXT);
      if (row?.cached) {
        cached = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(cached).toBe(true);
  });

  it("session.onLogin prefetches blocked Exam IDs from a prior needs_login so retry hits cache", async () => {
    const contents: StubContents = {
      ...withContentForEveryExam(FISICA_I_ALL, FISICA_I_OPEN),
      [FISICA_I_PARTIAL_1]: textOnlyBundle(
        FISICA_I_PARTIAL_1,
        "FÍSICA I — Primer parcial 2024: calculeu l'acceleració centrípeta d'un satèl·lit en òrbita circular.",
        true,
      ),
      [FISICA_I_PARTIAL_2]: textOnlyBundle(
        FISICA_I_PARTIAL_2,
        "FÍSICA I — Segon parcial 2024: calculeu el treball realitzat per una força conservativa al llarg d'una trajectòria tancada.",
        true,
      ),
    };
    const stub = await useUpcommonsStub({ contents });
    const { seedPath } = await buildSeedFrom(stub);
    const dataDir = useTempDir("colzes-postlogin-prefetch-");

    const colzes = await startColzes({
      stub,
      seedPath,
      dataDir,
      prefetch: true,
      login: async () => {
        writeSessionToken(dataDir, stub.issueToken());
        return {
          logged_in: true,
          expires_at: new Date(Date.now() + 30 * 60_000).toISOString(),
          message: "Signed in.",
        };
      },
    });

    // 1. Logged out -> needs_login records FISICA_I_PARTIAL_1 and FISICA_I_PARTIAL_2 for post-login prefetch.
    const blocked = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "partial",
      max_exams: 2,
    });
    expect(blocked.status).toBe("needs_login");
    expect(stub.requestsOf("content")).toHaveLength(0);

    // 2. Completing login fires session.onLogin -> prefetches the blocked Exams in the background!
    const loginRes = await colzes.callTool("login", {});
    expect(loginRes.logged_in).toBe(true);

    // Wait until both blocked partials are cached locally by the post-login prefetch.
    await waitUntil(() => {
      const content = stub.requestsOf("content");
      return (
        content.some((r) => r.path.includes(FISICA_I_PARTIAL_1.slice(0, 8)) && r.path.endsWith("/content")) &&
        content.some((r) => r.path.includes(FISICA_I_PARTIAL_2.slice(0, 8)) && r.path.endsWith("/content"))
      );
    });
    // Wait until list_exams confirms both are saved in SQLite.
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const list = await colzes.callTool("list_exams", { subject_code: FISICA_I, kind: "partial" });
      if (list.cached_count >= 2) break;
      await new Promise((r) => setTimeout(r, 15));
    }

    // 3. Retry prepare_practice_exam -> served straight from cache with 0 extra content HTTP!
    const beforeRetry = stub.requestsOf("content").length;
    const retried = await colzes.callTool("prepare_practice_exam", {
      subject: FISICA_I,
      kind: "partial",
      max_exams: 2,
    });
    expect(retried.status).toBe("ready");
    expect(retried.exams).toHaveLength(2);
    expect(stub.requestsOf("content").length).toBe(beforeRetry);
  });
});

describe("RequestPriority wiring across ExamReader, syncSubject, and LiveLookup", () => {
  it("passes interactive for ExamReader.read/readPdf and LiveLookup, and background for prefetchTexts and syncSubject", async () => {
    const recorded: { method: string; priority: RequestOptions["priority"] }[] = [];
    const dataDir = useTempDir("colzes-priority-");
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const store = Store.open(dataDir);
    store.loadSeed(readFileSync(seedPath, "utf8"));
    const session = Session.open(dataDir);

    const spyClient: UpcommonsClient = {
      async searchExams(params, options) {
        recorded.push({ method: "searchExams", priority: options?.priority ?? params.priority });
        return { items: [], page: { size: 10, totalElements: 0, totalPages: 0, number: 0 } };
      },
      async listFiles(_examId, options) {
        recorded.push({ method: "listFiles", priority: options?.priority });
        return new Map([
          ["ORIGINAL", [{ uuid: "pdf-1", name: "exam.pdf", bundleName: "ORIGINAL", sizeBytes: 100 }]],
          ["TEXT", [{ uuid: "txt-1", name: "exam.pdf.txt", bundleName: "TEXT", sizeBytes: 50 }]],
        ]);
      },
      async downloadBitstream(id, options) {
        recorded.push({ method: `download:${id}`, priority: options?.priority });
        return id === "pdf-1"
          ? { bytes: new Uint8Array(syntheticPdf(["PDF line"])), contentType: "application/pdf" }
          : { bytes: new Uint8Array(Buffer.from("Exam text content", "utf8")), contentType: "text/plain" };
      },
      async renewSession(token) {
        return token;
      },
      async sessionStatus() {
        return { authenticated: false };
      },
      async logout() {},
    };

    try {
      const reader = new ExamReader(store, spyClient, session);

      // ExamReader.read defaults to "interactive"
      await reader.read(OPEN_WITH_TEXT);
      expect(recorded).toEqual([
        { method: "listFiles", priority: "interactive" },
        { method: "download:txt-1", priority: "interactive" },
      ]);

      // ExamReader.readPdf defaults to "interactive"
      recorded.length = 0;
      await reader.readPdf(OPEN_WITH_TEXT);
      expect(recorded).toEqual([{ method: "download:pdf-1", priority: "interactive" }]);

      // ExamReader.prefetchTexts uses "background"
      recorded.length = 0;
      reader.prefetchTexts([OPEN_WITHOUT_TEXT]);
      await waitUntil(() => recorded.length >= 2);
      expect(recorded).toEqual([
        { method: "listFiles", priority: "background" },
        { method: "download:txt-1", priority: "background" },
      ]);

      // syncSubject uses "background"
      recorded.length = 0;
      await syncSubject(FISICA_I, { store, reader, session });
      // OPEN_WITH_TEXT and OPEN_WITHOUT_TEXT are already cached; the 3rd open Exam is fetched with "background".
      expect(recorded.length).toBeGreaterThanOrEqual(2);
      expect(recorded.every((r) => r.priority === "background")).toBe(true);

      // LiveLookup uses "interactive"
      recorded.length = 0;
      const lookup = new LiveLookup(store, spyClient, { cooldownMs: 0 });
      await lookup.lookup("algorismia");
      expect(recorded).toEqual([{ method: "searchExams", priority: "interactive" }]);
    } finally {
      session.stop();
      store.close();
    }
  });
});
