import type { DSpaceItem } from "../upcommons/types.js";
import { parseTitle, type ExamKind } from "./title-parser.js";

/**
 * One Exam's metadata, normalised from a UPCommons item. This is what the seed
 * stores and the top-up (ticket 04) adds; extend it here when the store needs a
 * new field.
 */
export interface ExamRecord {
  id: string;
  handle: string;
  uri: string;
  /** Original title, always kept verbatim. */
  title: string;
  /** Parsed from the title (`title-parser.ts`); `unknown` when the title names no kind. */
  kind: ExamKind;
  /** Partial or Quiz number when the title gives one. */
  sequence: number | null;
  includesSolutions: boolean;
  /** Null when UPCommons has no parseable "NAME - CODE" course. */
  subject: { code: string; name: string } | null;
  degreePlans: string[];
  schools: string[];
  /** ISO 639-2 codes as tagged in UPCommons (`cat`, `spa`, `eng`); may be several. */
  languages: string[];
  /** Raw `dc.date.issued`: `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. */
  issued: string | null;
  year: number | null;
  access: "open" | "restricted";
  accessioned: string | null;
  lastModified: string | null;
}

export function toExamRecord(item: DSpaceItem): ExamRecord {
  const values = (field: string) => unique((item.metadata[field] ?? []).map((v) => v.value.trim()).filter(Boolean));
  const first = (field: string) => values(field)[0] ?? null;

  const issued = first("dc.date.issued");
  const yearMatch = issued?.match(/^(\d{4})/);
  const accessValue = first("dc.rights.access") ?? "";
  const title = first("dc.title") ?? item.name;
  const parsed = parseTitle(title);

  return {
    id: item.uuid,
    handle: item.handle,
    uri: first("dc.identifier.uri") ?? `https://hdl.handle.net/${item.handle}`,
    title,
    kind: parsed.kind,
    sequence: parsed.sequence,
    includesSolutions: parsed.includesSolutions,
    subject: parseSubject(first("dc.audience.course")),
    degreePlans: values("dc.audience.degree"),
    schools: values("dc.audience.mediator"),
    languages: values("dc.language.iso"),
    issued,
    year: yearMatch ? Number(yearMatch[1]) : null,
    access: /open access/i.test(accessValue) ? "open" : "restricted",
    accessioned: first("dc.date.accessioned"),
    lastModified: item.lastModified ?? null,
  };
}

/** "MÈTODES MATEMÀTICS I-II - 320001" → { name: "MÈTODES MATEMÀTICS I-II", code: "320001" }. */
export function parseSubject(course: string | null): ExamRecord["subject"] {
  if (!course) return null;
  const sep = course.lastIndexOf(" - ");
  if (sep <= 0) return null;
  const name = course.slice(0, sep).trim();
  const code = course.slice(sep + 3).trim();
  return name && code && !/\s/.test(code) ? { name, code } : null;
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
