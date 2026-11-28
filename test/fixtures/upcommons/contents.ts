import { syntheticPdf } from "./synthetic-pdf.js";

/**
 * Exam content the stub serves: each Exam's DSpace bundles and the files in
 * them. Bundle and file names/ids for OPEN_WITH_TEXT are the real ones recorded
 * from UPCommons on 2026-11-27 (`core/items/{id}/bundles`, then
 * `core/bundles/{id}/bitstreams` for ORIGINAL and TEXT); file *bodies* are
 * synthetic everywhere, so no real PDF is committed. The other two Exams'
 * bundles are synthetic, shaped the same way. See README.md.
 */
export interface StubFile {
  uuid: string;
  name: string;
  contentType: string;
  body: Buffer;
  /** Content answers 401 without a session (UPC-community-only Exams). */
  restricted?: boolean;
}

export interface StubBundle {
  uuid: string;
  name: string;
  files: StubFile[];
}

export type StubContents = Record<string, StubBundle[]>;

/** "FÍSICA I (Examen final, 1r quadrimestre)", open access, with UPCommons' TEXT bundle. */
export const OPEN_WITH_TEXT = "8998dcf7-4bbb-4ef7-8545-002647f931ed";
/** "FÍSICA I (Examen final, 2n quadrimestre)", open access, without a TEXT bundle. */
export const OPEN_WITHOUT_TEXT = "784c5894-2e24-4bf1-b9ca-5f056651062b";
/** "FÍSICA FONAMENTAL I (Examen final 1r quadrimestre)", restricted to the UPC community. */
export const RESTRICTED = "2c10bed4-e0ef-4ec2-911b-35011a08795d";

/** What UPCommons' TEXT bundle says for OPEN_WITH_TEXT (deliberately different from its PDF's text layer). */
export const UPCOMMONS_TEXT =
  "FÍSICA FONAMENTAL I, 16 de gener de 2025    EXAMEN DE LABORATORI  Permutació 1\n" +
  "1 Càlcul d'incerteses. Un grup d'estudiants vol determinar la constant elàstica d'una molla.\n";

/** The text layer of OPEN_WITHOUT_TEXT's PDF: what our own extraction should find. */
export const PDF_ONLY_LINES = [
  "FÍSICA I - Examen final, 2n quadrimestre",
  "Problema 1 (cinemàtica): un cos cau des de 20 m.",
  "Calculeu la velocitat a l'arribar a terra.",
];

const pdf = (uuid: string, name: string, lines: string[], restricted = false): StubFile => ({
  uuid,
  name,
  contentType: "application/pdf;charset=UTF-8",
  body: syntheticPdf(lines),
  restricted,
});
const text = (uuid: string, name: string, body: string): StubFile => ({
  uuid,
  name,
  contentType: "text/plain;charset=UTF-8",
  body: Buffer.from(body, "utf8"),
});
const png = (uuid: string, name: string): StubFile => ({
  uuid,
  name,
  contentType: "image/png",
  body: Buffer.from("89504e470d0a1a0a", "hex"),
});
const bundle = (uuid: string, name: string, files: StubFile[] = []): StubBundle => ({ uuid, name, files });

export function recordedContents(): StubContents {
  return {
    [OPEN_WITH_TEXT]: [
      bundle("5e27c6b3-cae7-48ea-90df-7263d26243cd", "METADATA"),
      bundle("405c5c46-0d71-401b-87fb-9aef0e7e6b9e", "ORIGINAL", [
        pdf("238126ca-d0ac-446b-86de-df283ac32deb", "sols laboratori.pdf", ["PDF text layer, not used when TEXT exists"]),
      ]),
      bundle("ed8e7a08-e256-490f-ad22-79d779c54a41", "LICENSE"),
      bundle("24d2729b-5383-4b4e-9374-814004e229c1", "THUMBNAIL", [
        png("5d6a0b4e-0000-4000-8000-000000000001", "sols laboratori.pdf.jpg"),
      ]),
      bundle("6fba253c-d2e9-4e95-ad9b-b0e3b6aca70c", "TEXT", [
        text("c00bf8e5-3b17-4d86-af70-ee017580d4d3", "sols laboratori.pdf.txt", UPCOMMONS_TEXT),
      ]),
    ],
    [OPEN_WITHOUT_TEXT]: [
      bundle("0f6c1a2e-0000-4000-8000-000000000010", "ORIGINAL", [
        pdf("0f6c1a2e-0000-4000-8000-000000000011", "final 2Q.pdf", PDF_ONLY_LINES),
      ]),
      bundle("0f6c1a2e-0000-4000-8000-000000000012", "THUMBNAIL", [
        png("0f6c1a2e-0000-4000-8000-000000000013", "final 2Q.pdf.jpg"),
      ]),
    ],
    [RESTRICTED]: [
      bundle("2c10bed4-0000-4000-8000-000000000020", "ORIGINAL", [
        pdf("2c10bed4-0000-4000-8000-000000000021", "final 1Q.pdf", ["Restricted Exam"], true),
      ]),
      bundle("2c10bed4-0000-4000-8000-000000000022", "TEXT", [
        { ...text("2c10bed4-0000-4000-8000-000000000023", "final 1Q.pdf.txt", "Restricted Exam text"), restricted: true },
      ]),
    ],
  };
}

/** FÍSICA I (240016): every Exam the recorded fixtures file under it. 3 open access, 5 restricted. */
export const FISICA_I = "240016";
export const FISICA_I_OPEN = [OPEN_WITH_TEXT, OPEN_WITHOUT_TEXT, "a8c31ce9-b0a8-4199-8fe2-cdca6108acb5"];
export const FISICA_I_RESTRICTED = [
  RESTRICTED,
  "1cc3f069-dc0b-4a03-b102-ae3ce960666d",
  "7a4ec67d-9cf6-4228-8e31-4e8825871f83",
  "868230d1-5583-472d-8ae6-0285e4fd2eab",
  "a6b15356-cc21-483f-a86a-539a0c5d5f3a",
];

/** The text in the synthetic PDF `withContentForEveryExam` gives an Exam that had no recorded content. */
export const syntheticExamText = (examId: string) => `Synthetic Exam ${examId}: problema de dinàmica`;

/**
 * `recordedContents()` plus a synthetic ORIGINAL bundle (one PDF, no TEXT) for
 * each of `examIds` that has no recorded content, restricted unless listed in `open`.
 * Lets a test sync a whole Subject without "no PDF" failures.
 */
export function withContentForEveryExam(examIds: string[], open: string[] = []): StubContents {
  const contents = recordedContents();
  for (const id of examIds) {
    if (contents[id]) continue;
    const base = id.slice(0, 8);
    contents[id] = [
      bundle(`${base}-0000-4000-8000-0000000000b0`, "ORIGINAL", [
        pdf(`${base}-0000-4000-8000-0000000000b1`, "examen.pdf", [syntheticExamText(id)], !open.includes(id)),
      ]),
    ];
  }
  return contents;
}

/**
 * `base` (default `recordedContents()`) with each Exam in `texts` replaced by a
 * synthetic ORIGINAL bundle: one PDF whose text layer is those lines, no TEXT
 * bundle. Restricted unless listed in `open`. For tests of what Colzes reads
 * from an Exam's header (ticket 12); keep lines Latin-1 (see syntheticPdf).
 */
export function withExamTexts(
  texts: Record<string, string[]>,
  { base = recordedContents(), open = [] }: { base?: StubContents; open?: string[] } = {},
): StubContents {
  const contents = { ...base };
  for (const [id, lines] of Object.entries(texts)) {
    const prefix = id.slice(0, 8);
    contents[id] = [
      bundle(`${prefix}-0000-4000-8000-0000000000c0`, "ORIGINAL", [
        pdf(`${prefix}-0000-4000-8000-0000000000c1`, "examen.pdf", lines, !open.includes(id)),
      ]),
    ];
  }
  return contents;
}
