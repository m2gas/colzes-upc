import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  CONTENT_TABLES,
  META_TABLE,
  METADATA_TABLE_NAMES,
  METADATA_TABLES,
  SCHEMA_VERSION,
  SEARCH_INDEX,
  SEARCH_INDEX_VERSION,
  SEED_FORMAT,
} from "./schema.js";
import {
  containsAnyWord,
  foldForSearch,
  ftsMatchExpression,
  matchName,
  NameMatch,
  snippetOf,
  type SearchWord,
} from "./search-text.js";
import { EXAM_KINDS, type ExamKind } from "../seed/title-parser.js";
import { examRowsSql, subjectRowSql } from "./rows.js";
import type { ExamRecord } from "../seed/exam-record.js";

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

/** What `search_exams` asks: plain keyword words plus `list_exams`' filters, with the Subject optional. */
export interface ExamSearch extends Omit<ExamFilters, "subjectCode"> {
  words: SearchWord[];
  subjectCode?: string;
}

/** A search hit: the `list_exams` fields plus its Subject, a snippet and where it matched. */
export interface ExamSearchHit extends ExamSummary {
  subject: { code: string; name: string } | null;
  snippet: string;
  matched_in: ("title" | "text")[];
}

export interface ExamSearchResults {
  exams: ExamSearchHit[];
  /** Matching Exams under every filter, before the result cap. */
  total_matches: number;
  /** Matching Exams per kind under every filter except `kind`. */
  kind_counts: Record<ExamKind, number>;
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

/** An Exam as `get_exam` needs it from the index. */
export interface ExamRef {
  id: string;
  title: string;
  uri: string;
  access: "open" | "restricted";
}

/** Where an Exam's text came from: UPCommons' TEXT bundle, or our own PDF extraction. */
export type TextSource = "upcommons" | "extracted";

export interface CachedExamContent {
  text: string;
  text_source: TextSource;
  pdf_size: number;
}

export const STORE_FILE = "colzes.sqlite";
/** Downloaded PDFs live here, inside the data directory, one `<exam id>.pdf` each. */
const PDF_DIR = "pdfs";
const MAX_SUBJECT_RESULTS = 50;
const MAX_SEARCH_RESULTS = 50;

/**
 * The local store: SQLite in the per-user data directory. Owns the schema; the
 * rest of Colzes only sees the methods below. Add a method per question a tool
 * needs answered, returning plain tool-shaped data.
 */
export class Store {
  private constructor(
    private readonly db: DatabaseSync,
    private readonly pdfDir: string,
  ) {}

  static open(dataDir: string): Store {
    mkdirSync(dataDir, { recursive: true });
    const pdfDir = join(dataDir, PDF_DIR);
    mkdirSync(pdfDir, { recursive: true });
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
    db.exec(CONTENT_TABLES);
    const store = new Store(db, pdfDir);
    store.migrate();
    store.ensureSearchIndex();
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
      this.rebuildSearchIndex();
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
        this.indexExamForSearch(r.id);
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

  /** Exams whose content is cached locally. */
  private countCachedExams(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS n FROM exam_contents").get() as { n: number };
    return Number(row.n);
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
        `SELECT e.id, e.title, e.year, e.kind, e.sequence, e.includes_solutions, e.access, e.uri,
                EXISTS (SELECT 1 FROM exam_contents c WHERE c.exam_id = e.id) AS cached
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
      cached: number;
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
        cached: Boolean(r.cached),
      }));

    return { subject, exams, kind_counts };
  }

  /** One Exam from the index, or undefined if no Exam has that id. */
  getExam(id: string): ExamRef | undefined {
    const row = this.db.prepare("SELECT id, title, uri, access FROM exams WHERE id = ?").get(id) as ExamRef | undefined;
    return row ? { ...row } : undefined;
  }

  /** The Exam's downloaded text, if it has been read before. */
  getExamContent(id: string): CachedExamContent | undefined {
    const row = this.db
      .prepare("SELECT text, text_source, pdf_size FROM exam_contents WHERE exam_id = ?")
      .get(id) as CachedExamContent | undefined;
    return row ? { text: row.text, text_source: row.text_source, pdf_size: Number(row.pdf_size) } : undefined;
  }

  /** Keeps a downloaded Exam: the PDF as a file, the text in the database (written last, so it marks completion). */
  saveExamContent(id: string, content: { pdf: Uint8Array; text: string; textSource: TextSource }): void {
    const file = this.pdfFile(id);
    const partial = `${file}.part`;
    writeFileSync(partial, content.pdf);
    renameSync(partial, file);
    // The text and its search index row land together, so search never misses a cached Exam.
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO exam_contents(exam_id, text, text_source, pdf_size, cached_at) VALUES(?, ?, ?, ?, ?)
           ON CONFLICT(exam_id) DO UPDATE SET text = excluded.text, text_source = excluded.text_source,
             pdf_size = excluded.pdf_size, cached_at = excluded.cached_at`,
        )
        .run(id, content.text, content.textSource, content.pdf.byteLength, new Date().toISOString());
      this.indexExamForSearch(id);
    });
  }

  /** The cached PDF's bytes, or undefined if the Exam hasn't been downloaded. */
  readExamPdf(id: string): Uint8Array | undefined {
    if (!this.getExamContent(id)) return undefined;
    try {
      return readFileSync(this.pdfFile(id));
    } catch {
      return undefined;
    }
  }

  /** Every downloaded Exam, newest year first. */
  listCachedExams(): ExamRef[] {
    const rows = this.db
      .prepare(
        `SELECT e.id, e.title, e.uri, e.access FROM exam_contents c JOIN exams e ON e.id = c.exam_id
          ORDER BY e.year DESC, e.title, e.id`,
      )
      .all() as unknown as ExamRef[];
    return rows.map((r) => ({ ...r }));
  }

  /**
   * Full-text search over Exam titles and cached text: every word must appear,
   * in the title or the text. Best matches first (title words weigh more),
   * then newest. Filters as in listExams; null if `subjectCode` names no Subject.
   */
  searchExams(search: ExamSearch): ExamSearchResults | null {
    let subjectCode: string | null = null;
    if (search.subjectCode !== undefined) {
      const subject = this.db
        .prepare("SELECT code FROM subjects WHERE code = ? COLLATE NOCASE")
        .get(search.subjectCode.trim()) as { code: string } | undefined;
      if (!subject) return null;
      subjectCode = subject.code;
    }

    const rows = this.db
      .prepare(
        `SELECT e.id, e.title, e.year, e.kind, e.sequence, e.includes_solutions, e.access, e.uri,
                s.code AS subject_code, s.name AS subject_name,
                EXISTS (SELECT 1 FROM exam_contents c WHERE c.exam_id = e.id) AS cached
           FROM exam_search
           JOIN exams e ON e.id = exam_search.exam_id
           LEFT JOIN subjects s ON s.code = e.subject_code
          WHERE exam_search MATCH :match
            AND (:code IS NULL OR e.subject_code = :code)
            AND (:year_from IS NULL OR e.year >= :year_from)
            AND (:year_to IS NULL OR e.year <= :year_to)
            AND (:language IS NULL OR EXISTS (
                  SELECT 1 FROM exam_languages l WHERE l.exam_id = e.id AND l.language = :language COLLATE NOCASE))
          ORDER BY bm25(exam_search, 0.0, 4.0, 1.0), e.year IS NULL, e.year DESC, e.issued DESC, e.title, e.id`,
      )
      .all({
        match: ftsMatchExpression(search.words),
        code: subjectCode,
        year_from: search.yearFrom ?? null,
        year_to: search.yearTo ?? null,
        language: search.language ?? null,
      }) as {
      id: string;
      title: string;
      year: number | null;
      kind: ExamKind;
      sequence: number | null;
      includes_solutions: number;
      access: "open" | "restricted";
      uri: string;
      subject_code: string | null;
      subject_name: string | null;
      cached: number;
    }[];

    const kind_counts = Object.fromEntries(EXAM_KINDS.map((k) => [k, 0])) as Record<ExamKind, number>;
    for (const r of rows) kind_counts[r.kind]++;
    const matching = rows.filter((r) => !search.kind || r.kind === search.kind);

    const languages = this.db.prepare("SELECT language AS v FROM exam_languages WHERE exam_id = ? ORDER BY 1");
    const cachedText = this.db.prepare("SELECT text FROM exam_contents WHERE exam_id = ?");
    const exams = matching.slice(0, MAX_SEARCH_RESULTS).map((r): ExamSearchHit => {
      const text = (cachedText.get(r.id) as { text: string } | undefined)?.text ?? "";
      const inTitle = containsAnyWord(r.title, search.words);
      const inText = containsAnyWord(text, search.words);
      return {
        id: r.id,
        title: r.title,
        year: r.year === null ? null : Number(r.year),
        kind: r.kind,
        sequence: r.sequence === null ? null : Number(r.sequence),
        includes_solutions: Boolean(r.includes_solutions),
        languages: (languages.all(r.id) as { v: string }[]).map((l) => l.v),
        access: r.access,
        url: r.uri,
        cached: Boolean(r.cached),
        subject: r.subject_code === null ? null : { code: r.subject_code, name: r.subject_name ?? "" },
        snippet: snippetOf(inText ? text : r.title, search.words),
        matched_in: [...(inTitle ? (["title"] as const) : []), ...(inText ? (["text"] as const) : [])],
      };
    });

    return { exams, total_matches: matching.length, kind_counts };
  }

  /** Creates the search index if this store has none (or an outdated one) and fills it. */
  private ensureSearchIndex(): void {
    if (this.getMeta("search_index_version") === String(SEARCH_INDEX_VERSION)) return;
    this.transaction(() => {
      this.db.exec("DROP TABLE IF EXISTS exam_search");
      this.db.exec(SEARCH_INDEX);
      this.rebuildSearchIndex();
      this.setMeta("search_index_version", String(SEARCH_INDEX_VERSION));
    });
  }

  /** Refills the search index from every indexed Exam and its cached text. Call inside a transaction. */
  private rebuildSearchIndex(): void {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'exam_search'").get()) return;
    this.db.exec(`DELETE FROM exam_search;
      INSERT INTO exam_search(exam_id, title, text)
      SELECT e.id, colzes_fold(e.title), colzes_fold(COALESCE(c.text, ''))
        FROM exams e LEFT JOIN exam_contents c ON c.exam_id = e.id;`);
  }

  /** Re-indexes one Exam's title and cached text, after it was added or downloaded. */
  private indexExamForSearch(id: string): void {
    this.db.prepare("DELETE FROM exam_search WHERE exam_id = ?").run(id);
    this.db
      .prepare(
        `INSERT INTO exam_search(exam_id, title, text)
         SELECT e.id, colzes_fold(e.title), colzes_fold(COALESCE(c.text, ''))
           FROM exams e LEFT JOIN exam_contents c ON c.exam_id = e.id
          WHERE e.id = ?`,
      )
      .run(id);
  }

  private pdfFile(id: string): string {
    // Exam ids are UPCommons UUIDs; refuse anything that could escape the folder.
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error(`Not an Exam id: ${id}`);
    return join(this.pdfDir, `${id.toLowerCase()}.pdf`);
  }

  private migrate(): void {
    const { user_version } = this.db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (user_version === SCHEMA_VERSION) return;
    this.transaction(() => {
      for (const t of METADATA_TABLE_NAMES) this.db.exec(`DROP TABLE IF EXISTS ${t}`);
      this.db.exec(METADATA_TABLES);
      // The search index is derived from the dropped tables: empty it until the seed reloads.
      this.rebuildSearchIndex();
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

function blankToNull(v: string | undefined): string | null {
  return v?.trim() ? v.trim() : null;
}
