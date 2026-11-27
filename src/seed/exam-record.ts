import type { DSpaceItem } from "../upcommons/types.js";

/**
 * One Exam's metadata, normalised from a UPCommons item. This is what the seed
 * stores and the top-up (ticket 04) adds; extend it here when the store needs a
 * new field (e.g. parsed title fields in ticket 03).
 */
export interface ExamRecord {
  id: string;
  handle: string;
  uri: string;
  /** Original title, always kept verbatim. */
  title: string;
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

  return {
    id: item.uuid,
    handle: item.handle,
    uri: first("dc.identifier.uri") ?? `https://hdl.handle.net/${item.handle}`,
    title: first("dc.title") ?? item.name,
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
