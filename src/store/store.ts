import { readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  CONTENT_TABLES,
  LIVE_EXAMS,
  META_TABLE,
  METADATA_INDEXES,
  METADATA_TABLE_NAMES,
  METADATA_TABLES,
  SCHEMA_VERSION,
  SEARCH_INDEX,
  SEARCH_INDEX_VERSION,
  SEED_FORMAT,
  TEXT_KINDS,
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
import { EXAM_KINDS, examHeader, HEADER_PARSER_VERSION, parseExamHeader, type ExamKind } from "../seed/title-parser.js";
import { examRowsSql, subjectRowSql } from "./rows.js";
import { rankSubjects, type SubjectMatch } from "./subject-match.js";
import type { ExamRecord } from "../seed/exam-record.js";
import { parseTitleParserVersion } from "../seed/seed-file.js";
import { ensureDataDir, ensurePrivateDir, ensurePrivateFile, PDF_DIR, STORE_FILE, tightenDataDirEntries, writePrivateFile } from "../private-files.js";

export interface SubjectSummary {
  code: string;
  name: string;
  degree_plans: string[];
  schools: string[];
  exam_count: number;
  match: SubjectMatch;
}

/** Another Subject in the same School with the same folded name (typically an older Degree Plan code). */
export interface RelatedSubjectSummary {
  code: string;
  name: string;
  exam_count: number;
  degree_plans: string[];
}

/**
 * The student's default School and Degree Plan (ticket 15), exact names as tagged
 * in UPCommons. `unset`: never stored. `cleared`: the student wants none, so
 * Colzes doesn't ask for one again. `missing`: stored names the index no longer has.
 */
export interface StudentDefault {
  state: "unset" | "set" | "cleared";
  school: string | null;
  degree_plan: string | null;
  missing: string[];
}

/** A School / Degree Plan filter: what the student wrote (acronym or name fragment), or one exact name. */
export type NameFilter = string | { exact: string };

export interface DegreePlanSummary {
  name: string;
  exam_count: number;
}

/**
 * Where an Exam's kind came from: its title, the header of its downloaded text
 * (only when the title names no kind), or neither (`none`: kind `unknown`).
 */
export const KIND_SOURCES = ["title", "text", "none"] as const;
export type KindSource = (typeof KIND_SOURCES)[number];

/** An Exam's kind as the tools report it: the title's, else what its downloaded text says. */
export interface ExamKindInfo {
  kind: ExamKind;
  sequence: number | null;
  includes_solutions: boolean;
  kind_source: KindSource;
}

export interface ExamSummary extends ExamKindInfo {
  id: string;
  title: string;
  year: number | null;
  languages: string[];
  access: "open" | "restricted";
  url: string;
  cached: boolean;
}

/** What `colzes kind-report` prints: how downloaded Exams' kinds were found. */
export interface KindReport {
  exams_indexed: number;
  /** Every indexed Exam by where its kind comes from now. */
  kind_sources: Record<KindSource, number>;
  /** Indexed Exams whose title names no kind. */
  title_unknown: number;
  cached: {
    exams: number;
    title_unknown: number;
    /** Of those, classified from the text, per kind. */
    classified_from_text: Record<Exclude<ExamKind, "unknown">, number>;
    still_unknown: number;
    /** Cached Exams whose title names a kind: does the text say the same? */
    title_known: { agrees: number; disagrees: number; text_silent: number };
  };
  /** Every cached Exam, for checking by hand. */
  exams: {
    id: string;
    title: string;
    title_kind: ExamKind;
    text_kind: ExamKind;
    text_sequence: number | null;
    kind_source: KindSource;
    header: string;
  }[];
}

export interface ExamFilters {
  subjectCode: string;
  yearFrom?: number;
  yearTo?: number;
  kind?: ExamKind;
  /** ISO 639-2 code as tagged in UPCommons (`cat`, `spa`, `eng`). */
  language?: string;
  /** Maximum Exams to return, newest first; undefined or 0 means unlimited. */
  limit?: number;
}

export interface ExamListing {
  subject: { code: string; name: string };
  exams: ExamSummary[];
  /** Total matching Exams under every filter, before `limit`. */
  total_exams: number;
  /** How many of those matching Exams are already cached locally. */
  cached_count: number;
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

export { STORE_FILE };
/** Meta key of the student's default. `resetMetadata` must never delete it. */
const STUDENT_DEFAULT_KEY = "student_default";
const MAX_SUBJECT_RESULTS = 50;
const MAX_SEARCH_RESULTS = 50;

/**
 * The merged kind columns for an Exam `e` joined to its text-derived kind `t`
 * (TEXT_KIND_JOIN): the title's kind, sequence and solutions when the title
 * names a kind, else the text's. Every query that reports or filters by kind
 * uses this, so list_exams, search_exams, get_exam and kind_counts agree.
 */
const MERGED_KIND_COLUMNS = `
  CASE WHEN e.kind <> 'unknown' THEN e.kind ELSE COALESCE(t.kind, 'unknown') END AS kind,
  CASE WHEN e.kind <> 'unknown' THEN e.sequence ELSE t.sequence END AS sequence,
  (e.includes_solutions OR (e.kind = 'unknown' AND COALESCE(t.includes_solutions, 0))) AS includes_solutions,
  CASE WHEN e.kind <> 'unknown' THEN 'title'
       WHEN COALESCE(t.kind, 'unknown') <> 'unknown' THEN 'text'
       ELSE 'none' END AS kind_source`;
const TEXT_KIND_JOIN = "LEFT JOIN exam_text_kinds t ON t.exam_id = e.id";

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
    // Everything here is the student's only (ADR 0001); see private-files.ts.
    ensureDataDir(dataDir);
    const pdfDir = join(dataDir, PDF_DIR);
    ensurePrivateDir(pdfDir);
    ensurePrivateFile(join(dataDir, STORE_FILE)); // SQLite gives its -wal/-shm the same mode
    const db = new DatabaseSync(join(dataDir, STORE_FILE));
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    tightenDataDirEntries(dataDir);
    db.function("colzes_fold", { deterministic: true }, (text) =>
      typeof text === "string" ? foldForSearch(text) : null,
    );
    // How a name matches a user query (NameMatch: 0 none, 1 fragment, 2 acronym).
    db.function("colzes_match", { deterministic: true }, (name, query) =>
      typeof name === "string" && typeof query === "string" ? matchName(name, query) : NameMatch.None,
    );
    db.exec(META_TABLE);
    db.exec(CONTENT_TABLES);
    db.exec(TEXT_KINDS);
    db.exec(LIVE_EXAMS);
    const store = new Store(db, pdfDir);
    store.migrate();
    db.exec(METADATA_INDEXES);
    store.ensureSearchIndex();
    // Backfill: downloaded Exams whose text hasn't been read for a kind (by this parser version). Offline.
    store.transaction(() => store.readKindsFromCachedText());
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
    this.transaction(() => this.loadSeedRows(sql));
  }

  /**
   * Replaces every metadata table with a new seed, as after a SCHEMA_VERSION
   * bump: downloaded text (`exam_contents`), the kinds read from it and the
   * PDFs stay. Exams the top-up had added are dropped with the rest; the next
   * top-up fetches whatever is newer than the new seed. Atomic.
   */
  replaceSeed(sql: string): void {
    this.transaction(() => {
      this.resetMetadata();
      this.loadSeedRows(sql);
    });
  }

  /** Call inside a transaction. */
  private loadSeedRows(sql: string): void {
    const format = sql.match(/^-- format: (\d+)$/m)?.[1];
    if (Number(format) !== SEED_FORMAT) {
      throw new Error(`Unsupported seed format ${format ?? "(missing)"}; expected ${SEED_FORMAT}`);
    }
    const scopeIds = sql.match(/^-- scope-ids: (.*)$/m)?.[1] ?? "";
    const titleParserVersion = parseTitleParserVersion(sql.slice(0, 64 * 1024));
    this.db.exec(sql);
    this.rebuildSearchIndex();
    // Cached Exams back in the metadata after a rebuild: their Subject names are known again.
    this.readKindsFromCachedText();
    // Live-looked-up Exams the seed now covers are ordinary seed Exams again.
    this.db.exec("DELETE FROM live_exams WHERE exam_id IN (SELECT id FROM exams)");
    this.setMeta("seed_loaded_at", new Date().toISOString());
    this.setMeta("scope_ids", scopeIds);
    this.setMeta("title_parser_version", String(titleParserVersion));
  }

  /** The title parser that wrote the loaded seed's kinds; 1 for stores loaded before seeds recorded it. */
  seedTitleParserVersion(): number {
    return Number(this.getMeta("title_parser_version") ?? 1);
  }

  topUpWatermark(): TopUpWatermark {
    // Exams from a live lookup are outside the seed's scope and may be newer than what the top-up has seen.
    const row = this.db
      .prepare("SELECT MAX(accessioned) AS newest FROM exams WHERE id NOT IN (SELECT exam_id FROM live_exams)")
      .get() as { newest: string | null };
    return {
      scopeIds: (this.getMeta("scope_ids") ?? "").split(",").filter(Boolean),
      newestAccessioned: row.newest,
    };
  }

  /**
   * Adds Exams the index doesn't have yet, all or nothing. Returns how many were
   * new. `live`: they come from `find_subjects`' live lookup (outside the seed's
   * scope), so the top-up's watermark leaves them out.
   */
  addExams(records: ExamRecord[], options: { live?: boolean } = {}): number {
    const known = this.db.prepare("SELECT 1 FROM exams WHERE id = ?");
    const markLive = this.db.prepare("INSERT OR IGNORE INTO live_exams(exam_id, added_at) VALUES(?, ?)");
    const now = new Date().toISOString();
    let added = 0;
    this.transaction(() => {
      for (const r of records) {
        if (known.get(r.id)) {
          // Found again by the top-up: it's in the seed's scope after all.
          if (!options.live) this.db.prepare("DELETE FROM live_exams WHERE exam_id = ?").run(r.id);
          continue;
        }
        const rows = r.subject ? [subjectRowSql(r.subject), ...examRowsSql(r)] : examRowsSql(r);
        this.db.exec(rows.join("\n"));
        this.indexExamForSearch(r.id);
        if (options.live) markLive.run(r.id, now);
        added++;
      }
      if (added) this.readKindsFromCachedText();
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
   * Subjects matching the query by code, name, acronym, word starts, fragment
   * or (as a fallback) typo-tolerant words; see `rankSubjects` for the tiers
   * and their order. Optionally only Subjects with Exams tagged with a matching
   * School / Degree Plan (by acronym or name fragment). Subjects sharing a name
   * under different codes stay separate.
   */
  findSubjects({ query, school, degreePlan }: { query: string; school?: NameFilter; degreePlan?: NameFilter }): SubjectSummary[] {
    // Prefilter in SQL (Subjects with Exams, School / Degree Plan filters), rank names in JS,
    // and count Exams only for the Subjects that matched.
    const candidates = this.db
      .prepare(
        `SELECT s.code, s.name FROM subjects s
          WHERE EXISTS (SELECT 1 FROM exams e WHERE e.subject_code = s.code)
            AND (?1 IS NULL OR s.code IN (
                  SELECT xe.subject_code FROM exam_schools xs JOIN exams xe ON xe.id = xs.exam_id
                   WHERE xs.school IN (SELECT value FROM json_each(?1))))
            AND (?2 IS NULL OR s.code IN (
                  SELECT xe.subject_code FROM exam_degree_plans xd JOIN exams xe ON xe.id = xd.exam_id
                   WHERE xd.degree_plan IN (SELECT value FROM json_each(?2))))`,
      )
      .all(...[this.namesMatching("school", school), this.namesMatching("degree_plan", degreePlan)].map(jsonOrNull)) as {
      code: string;
      name: string;
    }[];
    const count = this.db.prepare("SELECT COUNT(*) AS n FROM exams WHERE subject_code = ?");
    const rows = rankSubjects(candidates, query, MAX_SUBJECT_RESULTS, (code) =>
      Number((count.get(code) as { n: number }).n),
    );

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
      exam_count: r.exam_count,
      match: r.match,
    }));
  }

  /**
   * Other Subjects in the same School(s) with the exact same folded name (typically
   * older Degree Plan codes of the same course), newest Exams first.
   */
  findRelatedSubjects(subjectCode: string): RelatedSubjectSummary[] {
    const primary = this.db
      .prepare("SELECT code, name FROM subjects WHERE code = ? COLLATE NOCASE")
      .get(subjectCode.trim()) as { code: string; name: string } | undefined;
    if (!primary) return [];

    const rows = this.db
      .prepare(
        `SELECT s.code, s.name, COUNT(e.id) AS exam_count, MAX(e.year) AS newest_year
           FROM subjects s
           JOIN exams e ON e.subject_code = s.code
          WHERE s.code <> ?1 COLLATE NOCASE
            AND colzes_fold(s.name) = ?2
            AND EXISTS (
                  SELECT 1
                    FROM exam_schools xs
                    JOIN exams xe ON xe.id = xs.exam_id
                   WHERE xe.subject_code = s.code
                     AND xs.school IN (
                           SELECT DISTINCT ps.school
                             FROM exam_schools ps
                             JOIN exams pe ON pe.id = ps.exam_id
                            WHERE pe.subject_code = ?1
                         )
                )
          GROUP BY s.code, s.name
          ORDER BY newest_year IS NULL, newest_year DESC, exam_count DESC, s.code`,
      )
      .all(primary.code, foldForSearch(primary.name)) as { code: string; name: string; exam_count: number }[];

    const plans = this.db.prepare(
      `SELECT DISTINCT d.degree_plan AS v FROM exam_degree_plans d JOIN exams e ON e.id = d.exam_id
        WHERE e.subject_code = ? ORDER BY 1`,
    );
    return rows.map((r) => ({
      code: r.code,
      name: r.name,
      exam_count: Number(r.exam_count),
      degree_plans: (plans.all(r.code) as { v: string }[]).map((p) => p.v),
    }));
  }

  /**
   * Degree Plans with the number of Exams tagged with each. With `school`, only
   * Exams also tagged with a matching School (by acronym or name fragment) count.
   */
  listDegreePlans({ school }: { school?: NameFilter } = {}): DegreePlanSummary[] {
    // One row per (Exam, Degree Plan) by the primary key, so COUNT(*) counts distinct Exams.
    // The School filter is resolved to its matching names first, so SQLite never calls back
    // into JS per row, and it gets its own statement: an `? IS NULL OR …` defeats the index.
    const schools = this.namesMatching("school", school);
    const rows = (
      schools === null
        ? this.db
            .prepare("SELECT degree_plan AS name, COUNT(*) AS exam_count FROM exam_degree_plans GROUP BY degree_plan ORDER BY degree_plan")
            .all()
        : this.db
            .prepare(
              `SELECT d.degree_plan AS name, COUNT(*) AS exam_count
                 FROM exam_degree_plans d
                WHERE d.exam_id IN (SELECT xs.exam_id FROM exam_schools xs WHERE xs.school IN (SELECT value FROM json_each(?)))
                GROUP BY d.degree_plan
                ORDER BY d.degree_plan`,
            )
            .all(JSON.stringify(schools))
    ) as { name: string; exam_count: number }[];
    return rows.map((r) => ({ name: r.name, exam_count: Number(r.exam_count) }));
  }

  /**
   * The School or Degree Plan names a filter matches (by acronym or name
   * fragment), or null for no filter. There are only a few hundred, so they
   * are matched in JS once and SQL filters with `IN`.
   */
  private namesMatching(column: "school" | "degree_plan", filter: NameFilter | undefined): string[] | null {
    if (typeof filter === "object") return [filter.exact];
    const query = blankToNull(filter);
    if (query === null) return null;
    return this.names(column).filter((name) => matchName(name, query) > NameMatch.None);
  }

  private names(column: "school" | "degree_plan"): string[] {
    const table = column === "school" ? "exam_schools" : "exam_degree_plans";
    const rows = this.db.prepare(`SELECT DISTINCT ${column} AS v FROM ${table} ORDER BY 1`).all() as { v: string }[];
    return rows.map((r) => r.v);
  }

  /** Every School in the index, sorted by name. */
  listSchools(): string[] {
    return this.names("school");
  }

  /** The Schools and Degree Plans a Subject's Exams are tagged with, or undefined if no such Subject. */
  subjectTags(code: string): { schools: string[]; degree_plans: string[] } | undefined {
    const subject = this.db.prepare("SELECT code FROM subjects WHERE code = ? COLLATE NOCASE").get(code.trim()) as
      | { code: string }
      | undefined;
    if (!subject) return undefined;
    const tags = (column: "school" | "degree_plan", table: "exam_schools" | "exam_degree_plans") =>
      (
        this.db
          .prepare(`SELECT DISTINCT t.${column} AS v FROM ${table} t JOIN exams e ON e.id = t.exam_id WHERE e.subject_code = ? ORDER BY 1`)
          .all(subject.code) as { v: string }[]
      ).map((r) => r.v);
    return { schools: tags("school", "exam_schools"), degree_plans: tags("degree_plan", "exam_degree_plans") };
  }

  /** The student's default, read afresh so servers sharing this data dir agree. */
  studentDefault(): StudentDefault {
    const stored = this.getMeta(STUDENT_DEFAULT_KEY);
    if (stored === undefined) return { state: "unset", school: null, degree_plan: null, missing: [] };
    const value = JSON.parse(stored) as { school: string; degree_plan: string } | null;
    if (value === null) return { state: "cleared", school: null, degree_plan: null, missing: [] };
    const missing = [];
    if (!this.db.prepare("SELECT 1 FROM exam_schools WHERE school = ? LIMIT 1").get(value.school)) missing.push(value.school);
    if (!this.db.prepare("SELECT 1 FROM exam_degree_plans WHERE degree_plan = ? LIMIT 1").get(value.degree_plan)) {
      missing.push(value.degree_plan);
    }
    return { state: "set", school: value.school, degree_plan: value.degree_plan, missing };
  }

  /** Stores the default; null means the student wants none. Not metadata: a seed or schema rebuild keeps it. */
  setStudentDefault(value: { school: string; degree_plan: string } | null): void {
    this.setMeta(STUDENT_DEFAULT_KEY, JSON.stringify(value));
  }

  /** A Subject's Exams, newest first, filtered by year range, language and kind. Null if no such Subject. */
  listExams(filters: ExamFilters): ExamListing | null {
    const subject = this.db
      .prepare("SELECT code, name FROM subjects WHERE code = ? COLLATE NOCASE")
      .get(filters.subjectCode.trim()) as { code: string; name: string } | undefined;
    if (!subject) return null;

    const rows = this.db
      .prepare(
        `SELECT e.id, e.title, e.year, e.access, e.uri, ${MERGED_KIND_COLUMNS},
                EXISTS (SELECT 1 FROM exam_contents c WHERE c.exam_id = e.id) AS cached
           FROM exams e ${TEXT_KIND_JOIN}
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
      kind_source: KindSource;
      access: "open" | "restricted";
      uri: string;
      cached: number;
    }[];

    const kind_counts = Object.fromEntries(EXAM_KINDS.map((k) => [k, 0])) as Record<ExamKind, number>;
    for (const r of rows) kind_counts[r.kind]++;

    const matching = rows.filter((r) => !filters.kind || r.kind === filters.kind);
    const total_exams = matching.length;
    const cached_count = matching.reduce((n, r) => n + (r.cached ? 1 : 0), 0);
    const shown = filters.limit && filters.limit > 0 ? matching.slice(0, filters.limit) : matching;

    const languages = this.db.prepare("SELECT language AS v FROM exam_languages WHERE exam_id = ? ORDER BY 1");
    const exams = shown.map((r) => ({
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
      kind_source: r.kind_source,
    }));

    return { subject, exams, total_exams, cached_count, kind_counts };
  }

  /** One Exam from the index, or undefined if no Exam has that id. */
  getExam(id: string): ExamRef | undefined {
    const row = this.db.prepare("SELECT id, title, uri, access FROM exams WHERE id = ?").get(id) as ExamRef | undefined;
    return row ? { ...row } : undefined;
  }

  /** What a citation of the Exam shows, or undefined if no Exam has that id. */
  getExamCitation(id: string): { title: string; year: number | null; uri: string } | undefined {
    const row = this.db.prepare("SELECT title, year, uri FROM exams WHERE id = ?").get(id) as
      | { title: string; year: number | null; uri: string }
      | undefined;
    return row ? { title: row.title, year: row.year === null ? null : Number(row.year), uri: row.uri } : undefined;
  }

  /** The Exam's kind as list_exams reports it, or undefined if no Exam has that id. */
  getExamKind(id: string): ExamKindInfo | undefined {
    const row = this.db.prepare(`SELECT ${MERGED_KIND_COLUMNS} FROM exams e ${TEXT_KIND_JOIN} WHERE e.id = ?`).get(id) as
      | { kind: ExamKind; sequence: number | null; includes_solutions: number; kind_source: KindSource }
      | undefined;
    if (!row) return undefined;
    return {
      kind: row.kind,
      sequence: row.sequence === null ? null : Number(row.sequence),
      includes_solutions: Boolean(row.includes_solutions),
      kind_source: row.kind_source,
    };
  }

  /** The Exam's downloaded text, if it has been read before. */
  getExamContent(id: string): CachedExamContent | undefined {
    const row = this.db
      .prepare("SELECT text, text_source, pdf_size FROM exam_contents WHERE exam_id = ?")
      .get(id) as CachedExamContent | undefined;
    return row ? { text: row.text, text_source: row.text_source, pdf_size: Number(row.pdf_size) } : undefined;
  }

  /** Keeps a downloaded Exam's PDF, as a file. */
  saveExamPdf(id: string, pdf: Uint8Array): void {
    const file = this.pdfFile(id);
    const partial = `${file}.part`;
    writePrivateFile(partial, pdf);
    renameSync(partial, file);
  }

  /** Keeps a downloaded Exam's text. Its PDF is kept separately, only once someone reads it (`saveExamPdf`). */
  saveExamContent(id: string, content: { text: string; textSource: TextSource; pdfSize: number }): void {
    // The text and its search index row land together, so search never misses a cached Exam.
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO exam_contents(exam_id, text, text_source, pdf_size, cached_at) VALUES(?, ?, ?, ?, ?)
           ON CONFLICT(exam_id) DO UPDATE SET text = excluded.text, text_source = excluded.text_source,
             pdf_size = excluded.pdf_size, cached_at = excluded.cached_at`,
        )
        .run(id, content.text, content.textSource, content.pdfSize, new Date().toISOString());
      this.indexExamForSearch(id);
      this.readKindsFromCachedText(id);
    });
  }

  /** The cached PDF's bytes, or undefined if it hasn't been downloaded. */
  readExamPdf(id: string): Uint8Array | undefined {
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

    // Two passes: every match ranked with only its kind (common words match thousands of
    // Exams across every School), then the full row for the Exams actually returned.
    const ranked = this.db
      .prepare(
        `SELECT e.id, CASE WHEN e.kind <> 'unknown' THEN e.kind ELSE COALESCE(t.kind, 'unknown') END AS kind
           FROM exam_search
           JOIN exams e ON e.id = exam_search.exam_id
           ${TEXT_KIND_JOIN}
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
      }) as { id: string; kind: ExamKind }[];

    const kind_counts = Object.fromEntries(EXAM_KINDS.map((k) => [k, 0])) as Record<ExamKind, number>;
    for (const r of ranked) kind_counts[r.kind]++;
    const matching = ranked.filter((r) => !search.kind || r.kind === search.kind);
    const shown = matching.slice(0, MAX_SEARCH_RESULTS).map((r) => r.id);

    const details = this.db
      .prepare(
        `SELECT e.id, e.title, e.year, e.access, e.uri, ${MERGED_KIND_COLUMNS},
                s.code AS subject_code, s.name AS subject_name,
                EXISTS (SELECT 1 FROM exam_contents c WHERE c.exam_id = e.id) AS cached
           FROM exams e
           ${TEXT_KIND_JOIN}
           LEFT JOIN subjects s ON s.code = e.subject_code
          WHERE e.id IN (SELECT value FROM json_each(?))`,
      )
      .all(JSON.stringify(shown)) as {
      id: string;
      title: string;
      year: number | null;
      kind: ExamKind;
      sequence: number | null;
      includes_solutions: number;
      kind_source: KindSource;
      access: "open" | "restricted";
      uri: string;
      subject_code: string | null;
      subject_name: string | null;
      cached: number;
    }[];
    const byId = new Map(details.map((r) => [r.id, r]));
    const rows = shown.map((id) => byId.get(id)!);

    const languages = this.db.prepare("SELECT language AS v FROM exam_languages WHERE exam_id = ? ORDER BY 1");
    const cachedText = this.db.prepare("SELECT text FROM exam_contents WHERE exam_id = ?");
    const exams = rows.map((r): ExamSearchHit => {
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
        kind_source: r.kind_source,
        subject: r.subject_code === null ? null : { code: r.subject_code, name: r.subject_name ?? "" },
        snippet: snippetOf(inText ? text : r.title, search.words),
        matched_in: [...(inTitle ? (["title"] as const) : []), ...(inText ? (["text"] as const) : [])],
      };
    });

    return { exams, total_matches: matching.length, kind_counts };
  }

  /**
   * How downloaded Exams' kinds were found, for the maintainer's
   * `colzes kind-report`. Reads only the local store.
   */
  kindReport(): KindReport {
    const sources = this.db
      .prepare(
        `SELECT kind_source, COUNT(*) AS n, SUM(title_kind = 'unknown') AS title_unknown
           FROM (SELECT e.kind AS title_kind, ${MERGED_KIND_COLUMNS} FROM exams e ${TEXT_KIND_JOIN})
          GROUP BY kind_source`,
      )
      .all() as { kind_source: KindSource; n: number; title_unknown: number }[];
    const kind_sources = Object.fromEntries(KIND_SOURCES.map((k) => [k, 0])) as Record<KindSource, number>;
    let indexed = 0;
    let titleUnknown = 0;
    for (const r of sources) {
      kind_sources[r.kind_source] = Number(r.n);
      indexed += Number(r.n);
      titleUnknown += Number(r.title_unknown);
    }

    const rows = this.db
      .prepare(
        `SELECT e.id, e.title, e.kind AS title_kind, COALESCE(t.kind, 'unknown') AS text_kind, t.sequence AS text_sequence,
                ${MERGED_KIND_COLUMNS}, c.text
           FROM exam_contents c JOIN exams e ON e.id = c.exam_id ${TEXT_KIND_JOIN}
          ORDER BY e.subject_code, e.year DESC, e.title, e.id`,
      )
      .all() as {
      id: string;
      title: string;
      title_kind: ExamKind;
      text_kind: ExamKind;
      text_sequence: number | null;
      kind_source: KindSource;
      text: string;
    }[];
    const classified = { final: 0, partial: 0, resit: 0, quiz: 0 };
    const titleKnown = { agrees: 0, disagrees: 0, text_silent: 0 };
    let cachedTitleUnknown = 0;
    for (const r of rows) {
      if (r.title_kind === "unknown") {
        cachedTitleUnknown++;
        if (r.text_kind !== "unknown") classified[r.text_kind]++;
      } else if (r.text_kind === "unknown") titleKnown.text_silent++;
      else if (r.text_kind === r.title_kind) titleKnown.agrees++;
      else titleKnown.disagrees++;
    }
    const classifiedTotal = Object.values(classified).reduce((a, b) => a + b, 0);
    return {
      exams_indexed: indexed,
      kind_sources,
      title_unknown: titleUnknown,
      cached: {
        exams: rows.length,
        title_unknown: cachedTitleUnknown,
        classified_from_text: classified,
        still_unknown: cachedTitleUnknown - classifiedTotal,
        title_known: titleKnown,
      },
      exams: rows.map((r) => ({
        id: r.id,
        title: r.title,
        title_kind: r.title_kind,
        text_kind: r.text_kind,
        text_sequence: r.text_sequence === null ? null : Number(r.text_sequence),
        kind_source: r.kind_source,
        header: examHeader(r.text),
      })),
    };
  }

  /**
   * Reads the kind from downloaded text with parseExamHeader: for one Exam
   * (just downloaded), or for every cached Exam not yet read by this parser
   * version (the backfill). Only Exams in the metadata are read, so the
   * Subject's name is known. Purely local. Call inside a transaction.
   */
  private readKindsFromCachedText(examId?: string): void {
    const rows = this.db
      .prepare(
        `SELECT c.exam_id, c.text, s.name AS subject_name
           FROM exam_contents c
           JOIN exams e ON e.id = c.exam_id
           LEFT JOIN subjects s ON s.code = e.subject_code
           LEFT JOIN exam_text_kinds t ON t.exam_id = c.exam_id
          WHERE ${examId === undefined ? "t.exam_id IS NULL OR t.parser_version <> :version" : "c.exam_id = :id"}`,
      )
      .all(examId === undefined ? { version: HEADER_PARSER_VERSION } : { id: examId }) as {
      exam_id: string;
      text: string;
      subject_name: string | null;
    }[];
    const upsert = this.db.prepare(
      `INSERT INTO exam_text_kinds(exam_id, kind, sequence, includes_solutions, parser_version) VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(exam_id) DO UPDATE SET kind = excluded.kind, sequence = excluded.sequence,
         includes_solutions = excluded.includes_solutions, parser_version = excluded.parser_version`,
    );
    for (const r of rows) {
      const parsed = parseExamHeader(r.text, r.subject_name);
      upsert.run(r.exam_id, parsed.kind, parsed.sequence, parsed.includesSolutions ? 1 : 0, HEADER_PARSER_VERSION);
    }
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
      this.resetMetadata();
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    });
  }

  /** Empty metadata tables, as before the first seed. Content tables are untouched. Call inside a transaction. */
  private resetMetadata(): void {
    for (const t of METADATA_TABLE_NAMES) this.db.exec(`DROP TABLE IF EXISTS ${t}`);
    this.db.exec(METADATA_TABLES);
    // The search index is derived from the dropped tables: empty it until the seed reloads.
    this.rebuildSearchIndex();
    this.db.exec("DELETE FROM meta WHERE key IN ('seed_loaded_at', 'scope_ids', 'title_parser_version', 'last_sync_at', 'top_up')");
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

function jsonOrNull(v: string[] | null): string | null {
  return v === null ? null : JSON.stringify(v);
}

function blankToNull(v: string | undefined): string | null {
  return v?.trim() ? v.trim() : null;
}
