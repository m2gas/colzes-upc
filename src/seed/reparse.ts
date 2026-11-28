import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { METADATA_TABLES, SEED_FORMAT } from "../store/schema.js";
import type { ExamRecord } from "./exam-record.js";
import { renderSeed } from "./sql.js";
import { parseTitle } from "./title-parser.js";

export interface ReparseResult {
  exams: number;
  /** Exams whose kind, sequence or includes-solutions changed. */
  changed: number;
}

/**
 * Maintainer: recomputes every Exam's parsed fields (kind, sequence,
 * includes-solutions) in a seed from the titles already in it, with the current
 * title parser, and writes the seed again (`colzes reparse-seed`). Offline: no
 * UPCommons requests. Everything else is kept as it was, and the seed records
 * the parser's version, so existing installs rebuild their index from it once.
 */
export function reparseSeedFile(inPath: string, outPath: string): ReparseResult {
  const { sql, ...result } = reparseSeed(readFileSync(inPath, "utf8"));
  writeFileSync(outPath, sql);
  return result;
}

export function reparseSeed(seedSql: string): ReparseResult & { sql: string } {
  const format = seedSql.match(/^-- format: (\d+)$/m)?.[1];
  if (Number(format) !== SEED_FORMAT) throw new Error(`Unsupported seed format ${format ?? "(missing)"}; expected ${SEED_FORMAT}`);
  const label = seedSql.match(/^-- scope: (.*)$/m)?.[1] ?? "";
  const scopeIds = (seedSql.match(/^-- scope-ids: (.*)$/m)?.[1] ?? "").split(",").filter(Boolean);

  const db = new DatabaseSync(":memory:");
  try {
    db.exec(METADATA_TABLES);
    db.exec(seedSql);
    // Tags in insertion order, which is the order UPCommons gave them.
    const tags = (table: string, column: string) => {
      const byExam = new Map<string, string[]>();
      for (const row of db.prepare(`SELECT exam_id, ${column} AS value FROM ${table} ORDER BY rowid`).all() as {
        exam_id: string;
        value: string;
      }[]) {
        byExam.set(row.exam_id, [...(byExam.get(row.exam_id) ?? []), row.value]);
      }
      return byExam;
    };
    const degreePlans = tags("exam_degree_plans", "degree_plan");
    const schools = tags("exam_schools", "school");
    const languages = tags("exam_languages", "language");
    const rows = db
      .prepare("SELECT e.*, s.name AS subject_name FROM exams e LEFT JOIN subjects s ON s.code = e.subject_code ORDER BY e.rowid")
      .all() as Record<string, any>[];

    let changed = 0;
    const records: ExamRecord[] = rows.map((r) => {
      const parsed = parseTitle(r.title);
      const includesSolutions = Boolean(r.includes_solutions);
      if (parsed.kind !== r.kind || parsed.sequence !== r.sequence || parsed.includesSolutions !== includesSolutions) changed++;
      return {
        id: r.id,
        handle: r.handle,
        uri: r.uri,
        title: r.title,
        kind: parsed.kind,
        sequence: parsed.sequence,
        includesSolutions: parsed.includesSolutions,
        subject: r.subject_code === null ? null : { code: r.subject_code, name: r.subject_name },
        degreePlans: degreePlans.get(r.id) ?? [],
        schools: schools.get(r.id) ?? [],
        languages: languages.get(r.id) ?? [],
        issued: r.issued,
        year: r.year,
        access: r.access,
        accessioned: r.accessioned,
        lastModified: r.last_modified,
      };
    });
    return { sql: renderSeed(records, { label, scopeIds }), exams: records.length, changed };
  } finally {
    db.close();
  }
}
