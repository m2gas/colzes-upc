import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { META_TABLE, METADATA_TABLE_NAMES, METADATA_TABLES, SCHEMA_VERSION, SEED_FORMAT } from "./schema.js";
import { foldForSearch, matchName, NameMatch } from "./search-text.js";
import { EXAM_KINDS, type ExamKind } from "../seed/title-parser.js";

export interface SubjectSummary {
  code: string;
  name: string;
  degree_plans: string[];
  schools: string[];
  exam_count: number;
}

export interface DegreePlanSummary {
  name: string;
  exam_count: number;
}

export interface ExamSummary {
  id: string;
  title: string;
  year: number | null;
  kind: ExamKind;
  sequence: number | null;
  includes_solutions: boolean;
  languages: string[];
  access: "open" | "restricted";
  url: string;
  cached: boolean;
}

export interface ExamFilters {
  subjectCode: string;
  yearFrom?: number;
  yearTo?: number;
  kind?: ExamKind;
  /** ISO 639-2 code as tagged in UPCommons (`cat`, `spa`, `eng`). */
  language?: string;
}

export interface ExamListing {
  subject: { code: string; name: string };
  exams: ExamSummary[];
  /** Exams per kind under every filter except `kind`, so a kind filter's misses stay visible. */
  kind_counts: Record<ExamKind, number>;
}

export const STORE_FILE = "colzes.sqlite";
const MAX_SUBJECT_RESULTS = 50;

/**
 * The local store: SQLite in the per-user data directory. Owns the schema; the
 * rest of Colzes only sees the methods below. Add a method per question a tool
 * needs answered, returning plain tool-shaped data.
 */
export class Store {
  private constructor(private readonly db: DatabaseSync) {}

  static open(dataDir: string): Store {
    mkdirSync(dataDir, { recursive: true });
    const db = new DatabaseSync(join(dataDir, STORE_FILE));
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    db.function("colzes_fold", { deterministic: true }, (text) =>
      typeof text === "string" ? foldForSearch(text) : null,
    );
    // How a name matches a user query (NameMatch: 0 none, 1 fragment, 2 acronym).
    db.function("colzes_match", { deterministic: true }, (name, query) =>
      typeof name === "string" && typeof query === "string" ? matchName(name, query) : NameMatch.None,
    );
    db.exec(META_TABLE);
    const store = new Store(db);
    store.migrate();
    return store;
  }

  close(): void {
    this.db.close();
  }

  /** True once a seed has been loaded into this store. */
  isSeeded(): boolean {
    return this.getMeta("seed_loaded_at") !== undefined;
  }

  /** Loads a seed rendered by `renderSeed`. Atomic: on any error nothing is kept. */
  loadSeed(sql: string): void {
    const format = sql.match(/^-- format: (\d+)$/m)?.[1];
    if (Number(format) !== SEED_FORMAT) {
      throw new Error(`Unsupported seed format ${format ?? "(missing)"}; expected ${SEED_FORMAT}`);
    }
    this.transaction(() => {
      this.db.exec(sql);
      this.setMeta("seed_loaded_at", new Date().toISOString());
    });
  }

  /**
   * Subjects whose code equals the query, whose acronym is the query, or whose
   * name contains it (case- and accent-insensitive). Optionally only Subjects
   * with Exams tagged with a matching School / Degree Plan (by acronym or name
   * fragment). Exact code first, then acronym matches, then by name; Subjects
   * sharing a name under different codes stay separate.
   */
  findSubjects({ query, school, degreePlan }: { query: string; school?: string; degreePlan?: string }): SubjectSummary[] {
    const rows = this.db
      .prepare(
        `SELECT s.code, s.name, COUNT(e.id) AS exam_count
           FROM subjects s JOIN exams e ON e.subject_code = s.code
          WHERE (s.code = ?1 COLLATE NOCASE OR colzes_match(s.name, ?1) > 0)
            AND (?2 IS NULL OR EXISTS (
                  SELECT 1 FROM exam_schools xs JOIN exams xe ON xe.id = xs.exam_id
                   WHERE xe.subject_code = s.code AND colzes_match(xs.school, ?2) > 0))
            AND (?3 IS NULL OR EXISTS (
                  SELECT 1 FROM exam_degree_plans xd JOIN exams xe ON xe.id = xd.exam_id
                   WHERE xe.subject_code = s.code AND colzes_match(xd.degree_plan, ?3) > 0))
          GROUP BY s.code
          ORDER BY (s.code = ?1 COLLATE NOCASE) DESC, colzes_match(s.name, ?1) DESC, s.name, s.code
          LIMIT ${MAX_SUBJECT_RESULTS}`,
      )
      .all(query.trim(), blankToNull(school), blankToNull(degreePlan)) as { code: string; name: string; exam_count: number }[];

    const plans = this.db.prepare(
      `SELECT DISTINCT d.degree_plan AS v FROM exam_degree_plans d JOIN exams e ON e.id = d.exam_id
        WHERE e.subject_code = ? ORDER BY 1`,
    );
    const schools = this.db.prepare(
      `SELECT DISTINCT s.school AS v FROM exam_schools s JOIN exams e ON e.id = s.exam_id
        WHERE e.subject_code = ? ORDER BY 1`,
    );
    const column = (stmt: typeof plans, code: string) => (stmt.all(code) as { v: string }[]).map((r) => r.v);

    return rows.map((r) => ({
      code: r.code,
      name: r.name,
      degree_plans: column(plans, r.code),
      schools: column(schools, r.code),
      exam_count: Number(r.exam_count),
    }));
  }

  /**
   * Degree Plans with the number of Exams tagged with each. With `school`, only
   * Exams also tagged with a matching School (by acronym or name fragment) count.
   */
  listDegreePlans({ school }: { school?: string } = {}): DegreePlanSummary[] {
    const rows = this.db
      .prepare(
        `SELECT d.degree_plan AS name, COUNT(DISTINCT d.exam_id) AS exam_count
           FROM exam_degree_plans d
          WHERE ?1 IS NULL OR EXISTS (
                SELECT 1 FROM exam_schools xs WHERE xs.exam_id = d.exam_id AND colzes_match(xs.school, ?1) > 0)
          GROUP BY d.degree_plan
          ORDER BY d.degree_plan`,
      )
      .all(blankToNull(school)) as { name: string; exam_count: number }[];
    return rows.map((r) => ({ name: r.name, exam_count: Number(r.exam_count) }));
  }

  /** A Subject's Exams, newest first, filtered by year range, language and kind. Null if no such Subject. */
  listExams(filters: ExamFilters): ExamListing | null {
    const subject = this.db
      .prepare("SELECT code, name FROM subjects WHERE code = ? COLLATE NOCASE")
      .get(filters.subjectCode.trim()) as { code: string; name: string } | undefined;
    if (!subject) return null;

    const rows = this.db
      .prepare(
        `SELECT e.id, e.title, e.year, e.kind, e.sequence, e.includes_solutions, e.access, e.uri
           FROM exams e
          WHERE e.subject_code = :code
            AND (:year_from IS NULL OR e.year >= :year_from)
            AND (:year_to IS NULL OR e.year <= :year_to)
            AND (:language IS NULL OR EXISTS (
                  SELECT 1 FROM exam_languages l WHERE l.exam_id = e.id AND l.language = :language COLLATE NOCASE))
          ORDER BY e.year IS NULL, e.year DESC, e.issued DESC, e.title, e.id`,
      )
      .all({
        code: subject.code,
        year_from: filters.yearFrom ?? null,
        year_to: filters.yearTo ?? null,
        language: filters.language ?? null,
      }) as {
      id: string;
      title: string;
      year: number | null;
      kind: ExamKind;
      sequence: number | null;
      includes_solutions: number;
      access: "open" | "restricted";
      uri: string;
    }[];

    const kind_counts = Object.fromEntries(EXAM_KINDS.map((k) => [k, 0])) as Record<ExamKind, number>;
    for (const r of rows) kind_counts[r.kind]++;

    const languages = this.db.prepare("SELECT language AS v FROM exam_languages WHERE exam_id = ? ORDER BY 1");
    const exams = rows
      .filter((r) => !filters.kind || r.kind === filters.kind)
      .map((r) => ({
        id: r.id,
        title: r.title,
        year: r.year === null ? null : Number(r.year),
        kind: r.kind,
        sequence: r.sequence === null ? null : Number(r.sequence),
        includes_solutions: Boolean(r.includes_solutions),
        languages: (languages.all(r.id) as { v: string }[]).map((l) => l.v),
        access: r.access,
        url: r.uri,
        // Nothing is downloaded yet; caching Exam content arrives with get_exam (ticket 05).
        cached: false,
      }));

    return { subject, exams, kind_counts };
  }

  private migrate(): void {
    const { user_version } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (user_version === SCHEMA_VERSION) return;
    this.transaction(() => {
      for (const t of METADATA_TABLE_NAMES) this.db.exec(`DROP TABLE IF EXISTS ${t}`);
      this.db.exec(METADATA_TABLES);
      this.db.exec("DELETE FROM meta WHERE key = 'seed_loaded_at'");
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }

  private getMeta(key: string): string | undefined {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value;
  }

  private setMeta(key: string, value: string): void {
    this.db.prepare("INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  private transaction(fn: () => void): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      fn();
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
}

function blankToNull(v: string | undefined): string | null {
  return v?.trim() ? v.trim() : null;
}
