import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { ExamReader, type LoginAdvice } from "../src/exams/reader.js";
import { cleanExamText, DEFAULT_MAX_CLEAN_CHARS, isCoverOnlyText } from "../src/exams/text-clean.js";
import { Store } from "../src/store/store.js";
import { createHttpUpcommonsClient, type ExamFiles, type UpcommonsClient } from "../src/upcommons/client.js";
import {
  OPEN_WITH_TEXT,
  OPEN_WITHOUT_TEXT,
  RESTRICTED,
  UPCOMMONS_TEXT,
  recordedContents,
} from "./fixtures/upcommons/contents.js";
import { syntheticPdf } from "./fixtures/upcommons/synthetic-pdf.js";
import { buildSeedFrom, FAST_CLIENT, startColzes, useTempDir, useUpcommonsStub } from "./support/harness.js";

const UPCOMMONS_COVER_MULTILINE = [
  "UNIVERSITAT POLITÈCNICA DE CATALUNYA",
  "BARCELONATECH",
  "UPCommons. Portal del coneixement obert de la UPC",
  "Servei de Biblioteques, Publicacions i Arxius",
  "",
  "FÍSICA I (Examen final, 2024)",
  "",
  "Tots els drets reservats. Aquest document és d'accés restringit a la comunitat UPC.",
  "Només es permet l'ús personal, docent i d'investigació. No es permet la seva reproducció,",
  "distribució ni comunicació pública sense l'autorització expressa dels titulars dels drets.",
  "",
  "Todos los derechos reservados. Este documento es de acceso restringido a la comunidad UPC.",
  "Queda prohibida la reproducción, distribución o comunicación pública sin autorización.",
  "",
  "All rights reserved. This document has restricted access to the UPC community.",
  "Reproduction, distribution or public communication without express permission is prohibited.",
  "",
  "Descarregat per estudiant@estudiantat.upc.edu el 15/05/2025",
  "https://upcommons.upc.edu/handle/2117/123456",
].join("\n");

const UPCOMMONS_COVER_SINGLE_LINE = UPCOMMONS_COVER_MULTILINE.replace(/\n+/g, " ");

function createMockSession(loggedIn: boolean): LoginAdvice & { setLoggedIn(v: boolean): void } {
  let state = loggedIn;
  return {
    status: () => ({ logged_in: state }),
    loginInstruction: () => "Ask the student to run `colzes login` in a terminal, then try again.",
    setLoggedIn(v: boolean) {
      state = v;
    },
  };
}

async function openSeededStore() {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  const dataDir = useTempDir("colzes-reader-");
  const store = Store.open(dataDir);
  store.loadSeed(readFileSync(seedPath, "utf8"));
  return { stub, store, dataDir, seedPath };
}

describe("isCoverOnlyText and cleanExamText", () => {
  it("detects empty and whitespace-only text as cover-only / scanned", () => {
    expect(isCoverOnlyText("")).toBe(true);
    expect(isCoverOnlyText("   \r\n\f\t  ")).toBe(true);
    expect(cleanExamText("")).toEqual({ text: "", truncated: false, is_scanned: true });
    expect(cleanExamText("  \n\f  ")).toEqual({ text: "", truncated: false, is_scanned: true });
  });

  it("detects multi-line and single-line (~835-char unpdf) UPCommons cover-only scans", () => {
    expect(UPCOMMONS_COVER_SINGLE_LINE.length).toBeGreaterThan(750);
    expect(isCoverOnlyText(UPCOMMONS_COVER_MULTILINE)).toBe(true);
    expect(isCoverOnlyText(UPCOMMONS_COVER_SINGLE_LINE)).toBe(true);

    const cleanedMulti = cleanExamText(UPCOMMONS_COVER_MULTILINE);
    expect(cleanedMulti.is_scanned).toBe(true);
    expect(cleanedMulti.text.length).toBeLessThan(80);

    const cleanedSingle = cleanExamText(UPCOMMONS_COVER_SINGLE_LINE);
    expect(cleanedSingle.is_scanned).toBe(true);
    expect(cleanedSingle.text.length).toBeLessThan(80);
  });

  it("strips the UPCommons cover block while preserving real Exam content", () => {
    const body =
      "Problema 1 (4 punts): Un bloc de massa m = 2 kg llisca per un pla inclinat 30 graus sense fregament.\n" +
      "Calculeu l'acceleració del bloc i la força normal exercida pel pla.\n\n" +
      "Problema 2 (6 punts): Determineu el treball realitzat per la força de la gravetat després de 5 m.";
    const raw = `${UPCOMMONS_COVER_MULTILINE}\f${body}\nDescarregat per estudiant@estudiantat.upc.edu el 15/05/2025`;

    expect(isCoverOnlyText(raw)).toBe(false);
    const result = cleanExamText(raw);
    expect(result.is_scanned).toBe(false);
    expect(result.truncated).toBe(false);
    expect(result.text).toContain("Problema 1 (4 punts):");
    expect(result.text).toContain("Problema 2 (6 punts):");
    expect(result.text).not.toMatch(/Tots els drets reservats|UPCommons|Descarregat per/i);
  });

  it("keeps real single-line Exam prose that has an inline UPCommons footer stamp", () => {
    const prose =
      "FÍSICA I - Examen final. Un bloc de massa m = 2 kg llisca per un pla inclinat de 30 graus amb coeficient de fregament 0.2 i recorre 10 metres abans d'aturar-se.";
    const raw = `${prose} - Descarregat per alumne@estudiantat.upc.edu https://upcommons.upc.edu/handle/2117/999999`;

    expect(isCoverOnlyText(raw)).toBe(false);
    const result = cleanExamText(raw);
    expect(result.is_scanned).toBe(false);
    expect(result.text).toContain("Un bloc de massa m = 2 kg");
    expect(result.text).not.toMatch(/Descarregat per|upcommons\.upc\.edu/i);
  });

  it("does not misclassify short non-cover Exam text as scanned", () => {
    expect(isCoverOnlyText(UPCOMMONS_TEXT)).toBe(false);
    const cleaned = cleanExamText(UPCOMMONS_TEXT);
    expect(cleaned.is_scanned).toBe(false);
    expect(cleaned.text).toContain("Càlcul d'incerteses");
  });

  it("normalizes line endings/whitespace and strips dot-leaders, blank underscores, and page numbers", () => {
    const raw = [
      "FÍSICA\u00a0I\u00ad\r\n",
      "Nom i cognoms: ________________________  DNI: ____________\r\n",
      "1. Cinemàtica ............................ 4 punts\r\n",
      "2. Dinàmica . . . . . . . . . . . . . . .  6 punts\r\n",
      "====================================\r\n",
      "Variable x_1 i foo_bar es conserven.\r\n",
      "Pàg. 1 de 4\r\n",
      "\r\n\r\n\r\n",
      "Problema 1: Calculeu la velocitat.\r\n",
      "2\r\n",
      "Problema 2: Matriu de valors:\r\n",
      "10\r\n",
      "20\r\n",
      "30\r\n",
      "- 3 -\r\n",
      "3 / 4\r\n",
    ].join("");

    const result = cleanExamText(raw);
    expect(result.text).not.toContain("\r");
    expect(result.text).not.toContain("\u00a0");
    expect(result.text).not.toContain("\u00ad");
    expect(result.text).not.toMatch(/_{4,}|\.{4,}|====/);
    expect(result.text).not.toMatch(/Pàg\. 1 de 4|- 3 -|3 \/ 4/);
    expect(result.text).toContain("Variable x_1 i foo_bar es conserven.");
    // Standalone page number "2" stripped, while numeric table rows 10/20/30 survive.
    expect(result.text.split("\n")).not.toContain("2");
    expect(result.text.split("\n")).toContain("10");
    expect(result.text.split("\n")).toContain("20");
    expect(result.text.split("\n")).toContain("30");
    expect(result.text).not.toMatch(/\n{3,}/);
  });

  it("strips repeated page headers/footers (>=12 chars, >=3x), keeping the first occurrence", () => {
    const header = "ETSEIB - FÍSICA I - Examen Final (1r Quadrimestre 2024)";
    const footer = "Departament de Física - Universitat Politècnica";
    const shortLine = "Solució:";
    const twiceLine = "Nota: useu g = 9.81 m/s^2 en tots els apartats.";

    const raw = [
      `${header} Pàg. 1/4`,
      "Problema 1: enunciat del primer problema.",
      shortLine,
      twiceLine,
      footer,
      `${header} Pàg. 2/4`,
      "Problema 2: enunciat del segon problema.",
      shortLine,
      twiceLine,
      footer,
      `${header} Pàg. 3/4`,
      "Problema 3: enunciat del tercer problema.",
      shortLine,
      footer,
    ].join("\n");

    const { text } = cleanExamText(raw);
    const lines = text.split("\n");
    expect(lines.filter((l) => l.startsWith(header))).toHaveLength(1);
    expect(lines.filter((l) => l === footer)).toHaveLength(1);
    // Short line (<12 chars) and 2x-repeated line are preserved.
    expect(lines.filter((l) => l === shortLine)).toHaveLength(3);
    expect(lines.filter((l) => l === twiceLine)).toHaveLength(2);
  });

  it("trims second and subsequent permutations in multi-permutation bundles without touching prose", () => {
    const filler =
      "Un sistema mecànic format per dues masses m1 = 3 kg i m2 = 5 kg connectades per una politja ideal " +
      "es deixa anar des del repòs. Determineu l'acceleració de cada massa, la tensió de la corda i la velocitat " +
      "després de recórrer una distància d = 2.5 metres.";
    const raw = [
      "FÍSICA FONAMENTAL I - 16 de gener de 2025",
      "EXAMEN DE LABORATORI  Permutació 1",
      `Problema 1: ${filler}`,
      "Problema 2: Calculeu la incertesa propagada.",
      "",
      "FÍSICA FONAMENTAL I - 16 de gener de 2025",
      "EXAMEN DE LABORATORI  Permutació 2",
      "Problema 1: Un altre sistema amb masses m1 = 4 kg i m2 = 6 kg.",
      "",
      "EXAMEN DE LABORATORI  Permutació 3",
      "Problema 1: Tercera permutació.",
    ].join("\n");

    const { text } = cleanExamText(raw);
    expect(text).toContain("Permutació 1");
    expect(text).toContain("incertesa propagada");
    expect(text).not.toContain("Permutació 2");
    expect(text).not.toContain("Permutació 3");
    expect(text).not.toContain("masses m1 = 4 kg");

    // Prose mentioning permutations in algebra must stay intact.
    const algebraProse =
      "ÀLGEBRA LINEAL - Examen Final\n" +
      `Problema 1: ${filler}\n` +
      "Considereu la permutació 1 del grup S_4 i compareu-la amb la permutació 2 del mateix grup.\n" +
      "Problema 2: Demostreu que el producte és parell.";
    const kept = cleanExamText(algebraProse);
    expect(kept.text).toContain("la permutació 2");
    expect(kept.text).toContain("Problema 2: Demostreu");
  });

  it("trims bilingual duplicates respecting options.language and never trims Solutions sections", () => {
    const catalanBody = [
      "Problema 1: Calculeu la velocitat final amb les dades del problema i determineu l'energia cinètica del cos.",
      "Justifiqueu tots els passos per obtenir la puntuació completa en aquest exercici de dinàmica.",
      "Problema 2: Trobeu el camp elèctric generat per aquesta distribució de càrrega en tots els punts de l'espai.",
    ].join("\n");
    const spanishBody = [
      "Problema 1: Calcule la velocidad final con los datos del problema y determine la energía cinética del cuerpo.",
      "Justifique todos los pasos para obtener la puntuación completa en este ejercicio de dinámica.",
      "Problema 2: Encuentre el campo eléctrico generado por esta distribución de carga en todos los puntos del espacio.",
    ].join("\n");

    const explicitBilingual = `FÍSICA I\n\nCATALÀ\n${catalanBody}\n\nCASTELLANO\n${spanishBody}`;
    const keepCat = cleanExamText(explicitBilingual);
    expect(keepCat.text).toContain("Calculeu la velocitat final");
    expect(keepCat.text).not.toContain("Calcule la velocidad final");

    const keepSpa = cleanExamText(explicitBilingual, { language: "spa" });
    expect(keepSpa.text).toContain("Calcule la velocidad final");
    expect(keepSpa.text).not.toContain("Calculeu la velocitat final");

    // Implicit bilingual (no banners, Problem 1 restarts in Spanish).
    const implicitBilingual = `FÍSICA I - Examen Final\n${catalanBody}\n\nFÍSICA I - Examen Final\n${spanishBody}`;
    const implicitSpa = cleanExamText(implicitBilingual, { language: "es" });
    expect(implicitSpa.text).toContain("Calcule la velocidad final");
    expect(implicitSpa.text).not.toContain("Calculeu la velocitat final");

    // Solutions section in another language (or same language) must NOT be trimmed.
    const withSolutions = `FÍSICA I\n${catalanBody}\n\nSOLUCIONS\n${spanishBody}`;
    const keptSolutions = cleanExamText(withSolutions);
    expect(keptSolutions.text).toContain("SOLUCIONS");
    expect(keptSolutions.text).toContain("Calcule la velocidad final");
  });

  it("soft-caps at maxChars (default 14000, 0 = unlimited)", () => {
    const para = "Problema d'examen amb un enunciat llarg de física clàssica i termodinàmica. ".repeat(15).trim();
    const longText = Array.from({ length: 20 }, (_, i) => `Secció ${i + 1}\n${para}`).join("\n\n");
    expect(longText.length).toBeGreaterThan(DEFAULT_MAX_CLEAN_CHARS);

    const def = cleanExamText(longText);
    expect(def.truncated).toBe(true);
    expect(def.text.length).toBeLessThanOrEqual(DEFAULT_MAX_CLEAN_CHARS);

    const custom = cleanExamText(longText, { maxChars: 2000 });
    expect(custom.truncated).toBe(true);
    expect(custom.text.length).toBeLessThanOrEqual(2000);
    expect(custom.text.endsWith("Secció")).toBe(false);

    const unlimited = cleanExamText(longText, { maxChars: 0 });
    expect(unlimited.truncated).toBe(false);
    expect(unlimited.text).toBe(longText);
  });

  it("never mutates raw text stored in SQLite", async () => {
    const { store } = await openSeededStore();
    try {
      const raw = `${UPCOMMONS_COVER_MULTILINE}\fProblema 1: Calculeu F = m*a amb m = 5 kg i a = 2 m/s^2 per trobar la força neta aplicada sobre el cos.`;
      store.saveExamContent(OPEN_WITH_TEXT, { text: raw, textSource: "upcommons", pdfSize: 1234 });

      const cachedBefore = store.getExamContent(OPEN_WITH_TEXT)!;
      const cleaned = cleanExamText(cachedBefore.text);
      expect(cleaned.text).not.toContain("UPCommons");

      const cachedAfter = store.getExamContent(OPEN_WITH_TEXT)!;
      expect(cachedAfter.text).toBe(raw);
    } finally {
      store.close();
    }
  });
});

describe("ExamReader fast auth pre-check, PDF hygiene, bitstream cache, and prefetch", () => {
  it("fails fast locally with 0 HTTP calls in read() and readPdf() when logged out for restricted Exams", async () => {
    const { stub, seedPath } = await openSeededStore();
    const colzes = await startColzes({ stub, seedPath });

    const beforeRead = stub.requestsOf("content").length;
    const readRes = await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED });
    expect(readRes.isError).toBe(true);
    expect(JSON.stringify(readRes.content)).toMatch(/restricted to the UPC community/);
    expect(stub.requestsOf("content")).toHaveLength(beforeRead);

    // Also test readPdf() when text is already cached in SQLite, PDF is not on disk, and user is logged out.
    const store = Store.open(colzes.dataDir);
    try {
      store.saveExamContent(RESTRICTED, { text: "Cached restricted text", textSource: "upcommons", pdfSize: 500 });
    } finally {
      store.close();
    }
    const beforePdf = stub.requestsOf("content").length;
    await expect(colzes.client.readResource({ uri: `colzes://exams/${RESTRICTED}/pdf` })).rejects.toThrow(
      /restricted to the UPC community/,
    );
    expect(stub.requestsOf("content")).toHaveLength(beforePdf);
  });

  it("still hits UPCommons and calls session.rejected() when an active token is revoked", async () => {
    const { stub, seedPath } = await openSeededStore();
    const colzes = await startColzes({ stub, seedPath, sessionToken: stub.issueToken() });
    stub.revokeSessions();

    const before = stub.requestsOf("content").length;
    const res = await colzes.callToolRaw("get_exam", { exam_id: RESTRICTED });
    expect(res.isError).toBe(true);
    expect(stub.requestsOf("content").length).toBeGreaterThan(before);
    expect((await colzes.callTool("status")).session.logged_in).toBe(false);
  });

  it("skips downloading 0-byte TEXT files without requesting them", async () => {
    const contents = recordedContents();
    const textFile = contents[OPEN_WITH_TEXT]!.find((b) => b.name === "TEXT")!.files[0]!;
    textFile.body = Buffer.alloc(0);

    const stub = await useUpcommonsStub({ contents });
    const { seedPath } = await buildSeedFrom(stub);
    const colzes = await startColzes({ stub, seedPath });

    const exam = await colzes.callTool("get_exam", { exam_id: OPEN_WITH_TEXT });
    expect(exam.text_source).toBe("extracted");
    expect(exam.text).toBe("PDF text layer, not used when TEXT exists");

    const paths = stub.requestsOf("content").map((r) => r.path);
    expect(paths).not.toContain(`core/bitstreams/${textFile.uuid}/content`);
    expect(paths).toEqual([
      `core/items/${OPEN_WITH_TEXT}/bundles`,
      "core/bitstreams/238126ca-d0ac-446b-86de-df283ac32deb/content",
    ]);
  });

  it("uses relaxed .txt matching (case-insensitive, stem .txt, largest .txt) and never downloads PDF solely for missing sizeBytes", async () => {
    const { store } = await openSeededStore();
    try {
      const downloaded: string[] = [];
      const filesByExam = new Map<string, ExamFiles>();

      const makeClient = (): UpcommonsClient => ({
        searchExams: async () => {
          throw new Error("not used");
        },
        listFiles: async (itemId) => filesByExam.get(itemId)!,
        downloadBitstream: async (bitstreamId) => {
          downloaded.push(bitstreamId);
          if (bitstreamId === "txt-ci") return { bytes: Buffer.from("Case insensitive match"), contentType: "text/plain" };
          if (bitstreamId === "txt-stem") return { bytes: Buffer.from("Stem match"), contentType: "text/plain" };
          if (bitstreamId === "txt-big") return { bytes: Buffer.from("Largest txt match"), contentType: "text/plain" };
          return { bytes: syntheticPdf(["Should not download PDF"]), contentType: "application/pdf" };
        },
        renewSession: async () => {
          throw new Error("not used");
        },
        sessionStatus: async () => ({ authenticated: false }),
        logout: async () => {},
      });

      const reader = new ExamReader(store, makeClient(), createMockSession(false));

      // 1. Case-insensitive `${pdfName}.txt` + pdfFile.sizeBytes === undefined -> no PDF download, pdf_size = 0.
      filesByExam.set(
        OPEN_WITH_TEXT,
        new Map([
          ["ORIGINAL", [{ uuid: "pdf-1", name: "ExamenFinal.pdf" }]],
          [
            "TEXT",
            [
              { uuid: "txt-zero", name: "ExamenFinal.pdf.txt", sizeBytes: 0 },
              { uuid: "txt-ci", name: "examenfinal.pdf.TXT", sizeBytes: 22 },
            ],
          ],
        ]),
      );
      const r1 = await reader.read(OPEN_WITH_TEXT);
      expect(r1.text).toBe("Case insensitive match");
      expect(r1.text_source).toBe("upcommons");
      expect(r1.pdf_size).toBe(0);
      expect(downloaded).toEqual(["txt-ci"]);

      // 2. Stem `.txt` match (`final 2Q.txt` for `final 2Q.pdf`).
      filesByExam.set(
        OPEN_WITHOUT_TEXT,
        new Map([
          ["ORIGINAL", [{ uuid: "pdf-2", name: "final 2Q.pdf", sizeBytes: 4096 }]],
          [
            "TEXT",
            [
              { uuid: "txt-other", name: "notes.txt", sizeBytes: 9999 },
              { uuid: "txt-stem", name: "FINAL 2Q.txt", sizeBytes: 10 },
            ],
          ],
        ]),
      );
      const r2 = await reader.read(OPEN_WITHOUT_TEXT);
      expect(r2.text).toBe("Stem match");
      expect(r2.pdf_size).toBe(4096);
      expect(downloaded).toEqual(["txt-ci", "txt-stem"]);

      // 3. Largest `.txt` fallback when names don't match PDF name.
      const thirdExam = "a8c31ce9-b0a8-4199-8fe2-cdca6108acb5";
      filesByExam.set(
        thirdExam,
        new Map([
          ["ORIGINAL", [{ uuid: "pdf-3", name: "paper.pdf", sizeBytes: 2048 }]],
          [
            "TEXT",
            [
              { uuid: "txt-small", name: "a.txt", sizeBytes: 50 },
              { uuid: "txt-big", name: "b.txt", sizeBytes: 500 },
            ],
          ],
        ]),
      );
      const r3 = await reader.read(thirdExam);
      expect(r3.text).toBe("Largest txt match");
      expect(downloaded).toEqual(["txt-ci", "txt-stem", "txt-big"]);
    } finally {
      store.close();
    }
  });

  it("caches pdfBitstreamId in memory so readPdf() skips a redundant listFiles() call", async () => {
    const { stub, store } = await openSeededStore();
    try {
      const client = createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl });
      const reader = new ExamReader(store, client, createMockSession(false));

      await reader.read(OPEN_WITH_TEXT);
      const { pdf } = await reader.readPdf(OPEN_WITH_TEXT);
      expect(pdf.byteLength).toBeGreaterThan(0);

      expect(stub.requestsOf("content").map((r) => r.path)).toEqual([
        `core/items/${OPEN_WITH_TEXT}/bundles`,
        "core/bitstreams/c00bf8e5-3b17-4d86-af70-ee017580d4d3/content",
        "core/bitstreams/238126ca-d0ac-446b-86de-df283ac32deb/content",
      ]);
    } finally {
      store.close();
    }
  });

  it("prefetchTexts() is fire-and-forget, TEXT-only, skips restricted when logged out, deduplicates, enforces 10-min cooldown, and ignores errors", async () => {
    const { stub, store } = await openSeededStore();
    try {
      let clock = 1_000_000;
      const session = createMockSession(false);
      const client = createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl, maxRetries: 0 });
      const reader = new ExamReader(store, client, session, { now: () => clock });

      // Prefetch: OPEN_WITH_TEXT (has TEXT), OPEN_WITHOUT_TEXT (no TEXT -> must NOT download PDF), RESTRICTED (logged out -> 0 HTTP).
      reader.prefetchTexts([OPEN_WITH_TEXT, OPEN_WITHOUT_TEXT, RESTRICTED]);

      await vi.waitFor(() => {
        expect(store.getExamContent(OPEN_WITH_TEXT)?.text).toBe(UPCOMMONS_TEXT);
        // OPEN_WITHOUT_TEXT's bundles were listed, confirming the prefetch loop finished it too.
        expect(stub.requestsOf("content").some((r) => r.path === `core/items/${OPEN_WITHOUT_TEXT}/bundles`)).toBe(true);
      });

      // Wait one tick to be sure no PDF download started for OPEN_WITHOUT_TEXT.
      await new Promise((r) => setTimeout(r, 25));
      const pathsAfterFirst = stub.requestsOf("content").map((r) => r.path);
      expect(pathsAfterFirst).toEqual([
        `core/items/${OPEN_WITH_TEXT}/bundles`,
        "core/bitstreams/c00bf8e5-3b17-4d86-af70-ee017580d4d3/content",
        `core/items/${OPEN_WITHOUT_TEXT}/bundles`,
      ]);
      expect(store.getExamContent(OPEN_WITHOUT_TEXT)).toBeUndefined();
      expect(store.getExamContent(RESTRICTED)).toBeUndefined();

      // Cooldown: calling prefetchTexts again within 10 minutes makes 0 HTTP calls for OPEN_WITHOUT_TEXT.
      const countBeforeCooldown = stub.requestsOf("content").length;
      reader.prefetchTexts([OPEN_WITHOUT_TEXT]);
      await new Promise((r) => setTimeout(r, 25));
      expect(stub.requestsOf("content")).toHaveLength(countBeforeCooldown);

      // After 10 minutes, cooldown expires and OPEN_WITHOUT_TEXT is attempted again.
      clock += 10 * 60_000;
      reader.prefetchTexts([OPEN_WITHOUT_TEXT]);
      await vi.waitFor(() => {
        expect(stub.requestsOf("content")).toHaveLength(countBeforeCooldown + 1);
      });

      // Errors during prefetch are swallowed cleanly and never surface as unhandled rejections.
      clock += 10 * 60_000;
      stub.failNext(1, 500);
      reader.prefetchTexts([OPEN_WITHOUT_TEXT]);
      await vi.waitFor(() => {
        expect(stub.requestsOf("content").some((r) => r.status === 500)).toBe(true);
      });

      // Already-aborted signal makes 0 HTTP calls.
      const aborted = new AbortController();
      aborted.abort();
      const beforeAbort = stub.requestsOf("content").length;
      clock += 10 * 60_000;
      reader.prefetchTexts([OPEN_WITHOUT_TEXT], aborted.signal);
      await new Promise((r) => setTimeout(r, 25));
      expect(stub.requestsOf("content")).toHaveLength(beforeAbort);
    } finally {
      store.close();
    }
  });

  it("deduplicates concurrent read() against an in-flight prefetchTexts()", async () => {
    const { stub, store } = await openSeededStore();
    try {
      const client = createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl });
      const reader = new ExamReader(store, client, createMockSession(false));

      stub.delayNext(1, 50);
      reader.prefetchTexts([OPEN_WITH_TEXT]);
      const content = await reader.read(OPEN_WITH_TEXT);
      expect(content.text).toBe(UPCOMMONS_TEXT);
      expect(stub.requestsOf("content").filter((r) => r.path === `core/items/${OPEN_WITH_TEXT}/bundles`)).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it("falls back cleanly when read() joins a TEXT-only prefetch on a PDF-only Exam", async () => {
    const { stub, store } = await openSeededStore();
    try {
      const client = createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl });
      const reader = new ExamReader(store, client, createMockSession(false));

      stub.delayNext(1, 40);
      reader.prefetchTexts([OPEN_WITHOUT_TEXT]);
      const content = await reader.read(OPEN_WITHOUT_TEXT);
      expect(content.text_source).toBe("extracted");
      expect(content.text).toContain("Problema 1 (cinemàtica)");
    } finally {
      store.close();
    }
  });

  it("lazy-imports unpdf inside extractPdfText() rather than statically at module load", () => {
    const source = readFileSync(new URL("../src/exams/pdf-text.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/^\s*import\s+.*["']unpdf["']/m);
    expect(source).toMatch(/await\s+import\(["']unpdf["']\)/);
  });
});
