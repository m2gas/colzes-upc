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
`;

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
