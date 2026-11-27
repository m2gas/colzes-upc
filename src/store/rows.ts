import type { ExamRecord } from "../seed/exam-record.js";

/**
 * ExamRecord ⇄ SQL rows. The single place that maps a record onto the metadata
 * tables in `schema.ts`; used both to render the seed file and to add Exams to a
 * live store, so the two can never drift apart.
 *
 * Statements name their columns, so adding a nullable column stays compatible
 * with older seeds.
 */
export function examRowsSql(r: ExamRecord): string[] {
  const rows = [
    insert("exams", {
      id: r.id,
      handle: r.handle,
      uri: r.uri,
      title: r.title,
      kind: r.kind,
      sequence: r.sequence,
      includes_solutions: r.includesSolutions ? 1 : 0,
      subject_code: r.subject?.code ?? null,
      issued: r.issued,
      year: r.year,
      access: r.access,
      accessioned: r.accessioned,
      last_modified: r.lastModified,
    }),
  ];
  for (const degree_plan of r.degreePlans) rows.push(insert("exam_degree_plans", { exam_id: r.id, degree_plan }));
  for (const school of r.schools) rows.push(insert("exam_schools", { exam_id: r.id, school }));
  for (const language of r.languages) rows.push(insert("exam_languages", { exam_id: r.id, language }));
  return rows;
}

export function subjectRowSql(subject: { code: string; name: string }): string {
  return insert("subjects", subject, "INSERT OR IGNORE");
}

type SqlValue = string | number | null;

function insert(table: string, row: Record<string, SqlValue>, verb = "INSERT"): string {
  const cols = Object.keys(row).join(",");
  const vals = Object.values(row).map(literal).join(",");
  return `${verb} INTO ${table}(${cols}) VALUES(${vals});`;
}

export function literal(v: SqlValue): string {
  if (v === null) return "NULL";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error(`Cannot write non-finite number ${v} to SQL`);
    return String(v);
  }
  // Single-line output keeps the seed diffable; NUL can't live in SQL text.
  const escaped = v.replace(/\0/g, "").replace(/'/g, "''").replace(/\r?\n|\r/g, "' || char(10) || '");
  return `'${escaped}'`;
}
