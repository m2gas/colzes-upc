import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { META_TABLE, METADATA_TABLE_NAMES, METADATA_TABLES, SCHEMA_VERSION, SEED_FORMAT } from "./schema.js";
import { foldForSearch } from "./search-text.js";
import { examRowsSql, subjectRowSql } from "./rows.js";
import type { ExamRecord } from "../seed/exam-record.js";

export interface SubjectSummary {
  code: string;
  name: string;
  degree_plans: string[];
  schools: string[];
  exam_count: number;
}

/** Where the next top-up starts from. */
export interface TopUpWatermark {
  /** UPCommons scopes the seed was harvested from; the top-up covers exactly these. */
  scopeIds: string[];
  /** Newest `dc.date.accessioned` in the index; null when the index is empty. */
  newestAccessioned: string | null;
}

/** Outcome of this store's most recent top-up attempt. */
export interface TopUpAttempt {
  state: "running" | "succeeded" | "failed" | "skipped";
  started_at: string;
  finished_at: string | null;
  exams_added: number | null;
  message: string | null;
}

export interface IndexStatus {
  exams_indexed: number;
  exams_cached: number;
  newest_exam_added_at: string | null;
  seed_loaded_at: string | null;
  last_sync_at: string | null;
  top_up: TopUpAttempt | null;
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
    const scopeIds = sql.match(/^-- scope-ids: (.*)$/m)?.[1] ?? "";
    this.transaction(() => {
      this.db.exec(sql);
      this.setMeta("seed_loaded_at", new Date().toISOString());
      this.setMeta("scope_ids", scopeIds);
    });
  }

  topUpWatermark(): TopUpWatermark {
    const row = this.db.prepare("SELECT MAX(accessioned) AS newest FROM exams").get() as { newest: string | null };
    return {
      scopeIds: (this.getMeta("scope_ids") ?? "").split(",").filter(Boolean),
      newestAccessioned: row.newest,
    };
  }

  /** Adds Exams the index doesn't have yet, all or nothing. Returns how many were new. */
  addExams(records: ExamRecord[]): number {
    const known = this.db.prepare("SELECT 1 FROM exams WHERE id = ?");
    let added = 0;
    this.transaction(() => {
      for (const r of records) {
        if (known.get(r.id)) continue;
        const rows = r.subject ? [subjectRowSql(r.subject), ...examRowsSql(r)] : examRowsSql(r);
        this.db.exec(rows.join("\n"));
        added++;
      }
    });
    return added;
  }

  recordTopUp(attempt: TopUpAttempt): void {
    this.transaction(() => {
      this.setMeta("top_up", JSON.stringify(attempt));
      if (attempt.state === "succeeded" && attempt.finished_at) this.setMeta("last_sync_at", attempt.finished_at);
    });
  }

  indexStatus(): IndexStatus {
    const row = this.db.prepare("SELECT COUNT(*) AS n, MAX(accessioned) AS newest FROM exams").get() as {
      n: number;
      newest: string | null;
    };
    const topUp = this.getMeta("top_up");
    return {
      exams_indexed: Number(row.n),
      exams_cached: this.countCachedExams(),
      newest_exam_added_at: row.newest,
      seed_loaded_at: this.getMeta("seed_loaded_at") ?? null,
      last_sync_at: this.getMeta("last_sync_at") ?? null,
      top_up: topUp ? (JSON.parse(topUp) as TopUpAttempt) : null,
    };
  }

  /** Exams whose content is cached locally. The cache arrives with get_exam (ticket 05); count it here. */
  private countCachedExams(): number {
    return 0;
  }

  /** Subjects whose code equals the query, or whose name contains it (case-insensitive). */
  findSubjects({ query }: { query: string }): SubjectSummary[] {
    const q = query.trim();
    const rows = this.db
      .prepare(
        `SELECT s.code, s.name, COUNT(e.id) AS exam_count
           FROM subjects s JOIN exams e ON e.subject_code = s.code
          WHERE s.code = ?1 COLLATE NOCASE
             OR instr(colzes_fold(s.name), colzes_fold(?1)) > 0
          GROUP BY s.code
          ORDER BY (s.code = ?1 COLLATE NOCASE) DESC, s.name, s.code
          LIMIT ${MAX_SUBJECT_RESULTS}`,
      )
      .all(q) as { code: string; name: string; exam_count: number }[];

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

  private migrate(): void {
    const { user_version } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (user_version === SCHEMA_VERSION) return;
    this.transaction(() => {
      for (const t of METADATA_TABLE_NAMES) this.db.exec(`DROP TABLE IF EXISTS ${t}`);
      this.db.exec(METADATA_TABLES);
      this.db.exec("DELETE FROM meta WHERE key IN ('seed_loaded_at', 'scope_ids', 'last_sync_at', 'top_up')");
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
