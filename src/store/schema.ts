/**
 * Local store schema. Internal to the store: tests never look at it.
 *
 * Metadata tables are rebuildable from the seed (+ top-up), so when
 * SCHEMA_VERSION changes the store drops and recreates them and reloads the
 * seed. Bump SCHEMA_VERSION whenever you change METADATA_TABLES.
 * Bump SEED_FORMAT only if old seeds can no longer be loaded.
 */
export const SCHEMA_VERSION = 3;
export const SEED_FORMAT = 1;

export const METADATA_TABLE_NAMES = ["exam_languages", "exam_schools", "exam_degree_plans", "exams", "subjects"];

/**
 * Indexes for the School / Degree Plan filters and list_degree_plans (ticket
 * 13: with every School, scanning tags per Subject took ~250 ms). `IF NOT
 * EXISTS`, so Store.open also adds them to an existing store without a
 * SCHEMA_VERSION bump or rebuild.
 */
export const METADATA_INDEXES = `
CREATE INDEX IF NOT EXISTS exam_schools_school ON exam_schools(school, exam_id);
CREATE INDEX IF NOT EXISTS exam_degree_plans_plan ON exam_degree_plans(degree_plan, exam_id);
`;

export const METADATA_TABLES = `
CREATE TABLE subjects (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL
);

CREATE TABLE exams (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL,
  uri TEXT NOT NULL,
  title TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'unknown' CHECK (kind IN ('final', 'partial', 'resit', 'quiz', 'unknown')),
  sequence INTEGER,
  includes_solutions INTEGER NOT NULL DEFAULT 0,
  subject_code TEXT REFERENCES subjects(code),
  issued TEXT,
  year INTEGER,
  access TEXT NOT NULL CHECK (access IN ('open', 'restricted')),
  accessioned TEXT,
  last_modified TEXT
);
CREATE INDEX exams_subject ON exams(subject_code);

CREATE TABLE exam_degree_plans (
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  degree_plan TEXT NOT NULL,
  PRIMARY KEY (exam_id, degree_plan)
);

CREATE TABLE exam_schools (
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  school TEXT NOT NULL,
  PRIMARY KEY (exam_id, school)
);

CREATE TABLE exam_languages (
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  language TEXT NOT NULL,
  PRIMARY KEY (exam_id, language)
);
${METADATA_INDEXES}`;

/** Key/value facts about the store itself (seed loaded at, last sync, …). */
export const META_TABLE = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

/**
 * Downloaded Exam content (ticket 05). Not a metadata table: it is never
 * rebuilt from the seed, so cached Exams survive a SCHEMA_VERSION bump. No
 * foreign key to `exams` for the same reason. The PDF itself is a file in the
 * data directory (see Store); this row is written last and marks it complete.
 */
export const CONTENT_TABLES = `
CREATE TABLE IF NOT EXISTS exam_contents (
  exam_id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  text_source TEXT NOT NULL CHECK (text_source IN ('upcommons', 'extracted')),
  pdf_size INTEGER NOT NULL,
  cached_at TEXT NOT NULL
);
`;

/**
 * What each downloaded Exam's text says about its kind (ticket 12), read by
 * parseExamHeader from `exam_contents`. Like that table, not a metadata table:
 * it survives SCHEMA_VERSION bumps, and has no foreign key to `exams`. Every
 * cached Exam gets a row, `unknown` included, so each text is read once;
 * `parser_version` (HEADER_PARSER_VERSION) marks rows to re-read when the rules
 * change. The kind tools report merges it with `exams.kind`: the title wins.
 */
export const TEXT_KINDS_TABLE = "exam_text_kinds";
export const TEXT_KINDS = `
CREATE TABLE IF NOT EXISTS ${TEXT_KINDS_TABLE} (
  exam_id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('final', 'partial', 'resit', 'quiz', 'unknown')),
  sequence INTEGER,
  includes_solutions INTEGER NOT NULL,
  parser_version INTEGER NOT NULL
);
`;

/**
 * Exams added by `find_subjects`' live lookup (ticket 14), from outside the
 * seed's scope. The top-up's watermark ignores them: they can be newer than
 * Exams in the seed's scope that the top-up hasn't fetched yet. Not a metadata
 * table, so adding it needs no SCHEMA_VERSION bump; ids left behind by a
 * metadata rebuild only lower the watermark (a slightly longer top-up), and
 * `loadSeed` drops the ones the new seed covers.
 */
export const LIVE_EXAMS = `
CREATE TABLE IF NOT EXISTS live_exams (
  exam_id TEXT PRIMARY KEY,
  added_at TEXT NOT NULL
);
`;

/**
 * Full-text index of Exam titles and cached text (ticket 08), FTS5. Not a
 * metadata table either: it is derived from `exams` and `exam_contents`, and the
 * store rebuilds it whenever those change wholesale (seed load, metadata
 * rebuild) and updates one row when an Exam is added or downloaded. Both
 * columns hold text already folded by foldForSearch, so the tokenizer does no
 * folding of its own. Bump SEARCH_INDEX_VERSION when this definition (or the
 * folding) changes: the store then recreates and refills it on open.
 */
export const SEARCH_INDEX_VERSION = 1;
export const SEARCH_INDEX = `
CREATE VIRTUAL TABLE exam_search USING fts5(
  exam_id UNINDEXED,
  title,
  text,
  tokenize = 'unicode61 remove_diacritics 0'
);
`;
