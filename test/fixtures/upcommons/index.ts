import { readFileSync } from "node:fs";
import type { DSpaceItem } from "../../../src/upcommons/types.js";

/** A recorded UPCommons item plus the discover scopes (community/collection UUIDs) it appears in. */
export interface StubExam {
  scopes: string[];
  item: DSpaceItem;
}

/** UPCommons' "Exàmens" community: the root holding every School's Exams. */
export const EXAMS_COMMUNITY = "760da645-0fb8-4837-b010-47aff4d724ca";

/** Real UPCommons scopes used in the fixtures. */
export const SCOPES = {
  /** Exàmens › ETSEIB sub-community: what the shipped config harvests. */
  ETSEIB: "973da59c-82da-493b-ae21-fdf8fadb5a90",
  /** Collection "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2010)". */
  GETI_2010: "014af86f-cfa3-4afe-97bc-87214f140264",
  /** Collection "GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)". */
  GETI_2022: "0d9fe49e-c9d3-4ac3-bb96-537e807000d4",
} as const;

/** A fresh deep copy of every recorded Exam (see README.md for provenance). */
export function recordedExams(): StubExam[] {
  return JSON.parse(readFileSync(new URL("./exams.json", import.meta.url), "utf8")) as StubExam[];
}

/** Extra recorded Exams covering more real title variants (see README.md); not served unless a test asks. */
export function titleVariantExams(): StubExam[] {
  return JSON.parse(readFileSync(new URL("./title-variants.json", import.meta.url), "utf8")) as StubExam[];
}

/** Real Subjects with near-identical names, rebuilt from the committed seed (see README.md); not served unless a test asks. */
export function similarNameExams(): StubExam[] {
  return JSON.parse(readFileSync(new URL("./similar-names.json", import.meta.url), "utf8")) as StubExam[];
}

/** Real ELECTROTÈCNIA Exams filed under older codes (240053, 23702); see README.md. */
export function olderElectrotecniaExams(): StubExam[] {
  return JSON.parse(readFileSync(new URL("./electrotecnia-older-plans.json", import.meta.url), "utf8")) as StubExam[];
}

/**
 * Real Exams from Schools outside the seed's scope (FIB, EPSEVG, ETSETB), recorded
 * in ticket 14 for the live Subject lookup; see README.md. Not served unless a test asks.
 */
export function outsideSeedExams(): StubExam[] {
  return JSON.parse(readFileSync(new URL("./outside-seed.json", import.meta.url), "utf8")) as StubExam[];
}
