/**
 * Title parser: what an Exam's UPCommons title says about its kind, its number
 * ("Partial 2") and whether it includes solutions. Pure; the original title is
 * always kept next to these fields, so a wrong or missing guess stays visible.
 *
 * `parseExamHeader` applies the same rules to the header of an Exam's
 * downloaded text, for Exams whose title names no kind (ticket 12).
 *
 * Deliberately not parsed: plan semester ("2n quadrimestre", "5è quadrimestre")
 * and calendar term ("primavera", "tardor"). See the spec.
 */

export const EXAM_KINDS = ["final", "partial", "resit", "quiz", "unknown"] as const;
export type ExamKind = (typeof EXAM_KINDS)[number];

export interface ParsedTitle {
  kind: ExamKind;
  /** Partial or Quiz number when the title gives one, else null. */
  sequence: number | null;
  includesSolutions: boolean;
}

const ORDINALS: Record<string, number> = {
  "1r": 1, "1er": 1, "1a": 1, primer: 1, primera: 1,
  "2n": 2, "2on": 2, "2a": 2, segon: 2, segona: 2,
  "3r": 3, "3er": 3, "3a": 3, tercer: 3, tercera: 3,
  "4t": 4, "4a": 4, quart: 4, quarta: 4,
};
const ORDINAL = Object.keys(ORDINALS).join("|");
/** "Midterm" appears in English headers ("Midterm exam"); no seed title uses it. */
const PARTIAL_WORDS = "parcial|partial|midterm";

export function parseTitle(title: string): ParsedTitle {
  const text = fold(withoutSubjectName(title));
  const includesSolutions = has(text, "solucio|solucion|solution") && !has(text, "sense solu|sin solu|without solu");

  // A bundle of several Exams ("Recull d'exàmens 2007-2013") has no single kind.
  if (has(text, "recull")) return { kind: "unknown", sequence: null, includesSolutions };

  // Order matters: "Examen final de reavaluació" is a Resit, "Examen parcial_Quiz" a Quiz.
  if (has(text, "reava|reevalua|resit")) return { kind: "resit", sequence: null, includesSolutions };
  if (has(text, "quiz|control")) return { kind: "quiz", sequence: numberOf(text, "quiz|control"), includesSolutions };
  if (has(text, PARTIAL_WORDS)) return { kind: "partial", sequence: numberOf(text, PARTIAL_WORDS), includesSolutions };
  if (has(text, "final(?!\\p{L})")) return { kind: "final", sequence: null, includesSolutions };
  return { kind: "unknown", sequence: null, includesSolutions };
}

/**
 * Bump when parseExamHeader's rules change: the store then re-reads the kind of
 * every downloaded Exam from its cached text, offline.
 */
export const HEADER_PARSER_VERSION = 1;

/** The header is at most this many non-empty lines and characters from the start of the text. */
const HEADER_MAX_LINES = 8;
const HEADER_MAX_CHARS = 600;

/**
 * Where the body starts: the first problem or question ("Problema 1", "Q1",
 * "Exercici 2.", "1) …"). Kind words after it ("temperatura final", "volum de
 * control", "derivades parcials") describe the problem, not the Exam.
 */
const BODY_START = new RegExp(
  "(?<![\\p{L}\\d])(?:(?:problema|problem|pregunta|exercici|ejercicio|exercise|questio|cuestion|question)s?\\s*(?:\\d|[ivx]+(?![\\p{L}])|[.:)])" +
    "|[pqt]\\d{1,2}(?![\\p{L}\\d])" +
    "|^\\s*\\d{1,2}\\s*[.)]\\s)",
  "mu",
);

/**
 * Phrases in a header that name a kind explicitly. Looser title words are not
 * enough here: a bare "final" or "control" is common in Exam text. Each phrase
 * is then classified by parseTitle, so both parsers share one vocabulary.
 */
const HEADER_MARKERS = new RegExp(
  [
    // Resit: these words never describe a problem.
    "(?:reava|reevalua|resit)\\p{L}*",
    // "Examen final", "Prova parcial 2", "Examen de control", "Final exam", "Midterm".
    `(?:examen|exam|prova|prueba)(?: de)? (?:final|${PARTIAL_WORDS}|control|quiz)(?:[\\s_\\-:]*\\d{1,2}(?![\\p{L}\\d]))?`,
    `(?:final|${PARTIAL_WORDS}) exam`,
    "midterm",
    // Numbered: "2n Parcial", "Segon Control", "Parcial 2", "Control-1", "Quiz 3".
    `(?:${ORDINAL}) (?:${PARTIAL_WORDS}|control|quiz)`,
    `(?:${PARTIAL_WORDS}|control|quiz)[\\s_\\-:]*\\d{1,2}(?![\\p{L}\\d])`,
    "quiz",
  ]
    .map((m) => `(?<![\\p{L}\\d])(?:${m})`)
    .join("|"),
  "gu",
);

/**
 * Solutions, in a header: "amb solucions", "enunciat i solucions", a line that
 * starts with "Solucions". Not the title's bare "solució", which headers use in
 * their instructions ("…que porten a la solució").
 */
const HEADER_SOLUTIONS = new RegExp(
  "(?<![\\p{L}\\d])(?:(?:amb|con|with|including|incloses?|incluidas?) (?:les |las |la |the )?solu" +
    "|enunciats? i (?:les )?solu|enunciados? y (?:las )?solu|statements? and (?:the )?solu" +
    "|solucionari|^(?:solucio|solucion|solution))",
  "mu",
);

/**
 * What the header of an Exam's downloaded text says about its kind, by
 * parseTitle's rules, but conservatively: only the first lines before the first
 * problem are read, the Subject's own name is ignored ("Examen de Control
 * Digital" is no Quiz), and only explicit markers count ("Examen final",
 * "Reavaluació", "2n Control", "Parcial 1", "Midterm exam"). A header that
 * names no kind, or several (other than "final de reavaluació", a Resit), is
 * `unknown`. Pure.
 */
export function parseExamHeader(text: string, subjectName?: string | null): ParsedTitle {
  let header = fold(examHeader(text), { keepLines: true });
  if (subjectName) header = header.split(fold(subjectName)).join(" ");

  const includesSolutions = HEADER_SOLUTIONS.test(header);
  const unknown: ParsedTitle = { kind: "unknown", sequence: null, includesSolutions };
  if (has(header, "recull")) return unknown;

  const found = [...header.matchAll(HEADER_MARKERS)].map((m) => parseTitle(m[0]));
  let kinds = new Set(found.map((f) => f.kind).filter((k) => k !== "unknown"));
  if (kinds.has("resit")) kinds.delete("final"); // "Examen final de reavaluació" is a Resit
  if (kinds.size !== 1) return unknown;

  const [kind] = kinds as Set<ExamKind>;
  const sequences = new Set(found.filter((f) => f.kind === kind && f.sequence !== null).map((f) => f.sequence));
  return { kind: kind!, sequence: sequences.size === 1 ? [...sequences][0]! : null, includesSolutions };
}

/** The first part of an Exam's text, up to the first problem: where its kind would be named. */
export function examHeader(text: string): string {
  const lines: string[] = [];
  for (const raw of text.split(/\r?\n|\f/)) {
    const line = raw.trim();
    if (!line) continue;
    const body = searchFolded(line, BODY_START);
    if (body >= 0) {
      if (body > 0) lines.push(line.slice(0, body).trim());
      break;
    }
    lines.push(line);
    if (lines.length >= HEADER_MAX_LINES) break;
  }
  return lines.join("\n").slice(0, HEADER_MAX_CHARS);
}

/** Where `pattern` first matches `line` once accents and case are folded, as an offset into `line`; -1 if nowhere. */
function searchFolded(line: string, pattern: RegExp): number {
  let folded = "";
  const origin: number[] = [];
  let offset = 0;
  for (const char of line) {
    const f = char.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    for (let i = 0; i < f.length; i++) origin.push(offset);
    folded += f;
    offset += char.length;
  }
  const at = folded.search(pattern);
  return at < 0 ? -1 : origin[at]!;
}

/**
 * True if one of the words starts in the text. Word starts are checked by hand
 * because `\b` sees no boundary in "parcial_Quiz".
 */
function has(text: string, words: string): boolean {
  return new RegExp(`(?<![\\p{L}\\d])(?:${words})`, "u").test(text);
}

/**
 * The number of a Partial or Quiz: an ordinal before the word ("3r Parcial 1",
 * "Segon Control") wins, else a bare number after it ("Examen Parcial - 2",
 * "Quiz2"). A number followed by letters is a plan semester ("parcial 2n
 * quadrimestre"), not the sequence.
 */
function numberOf(text: string, words: string): number | null {
  const before = text.match(new RegExp(`(?:^|[^\\p{L}\\d])(${ORDINAL})\\s+(?:${words})`, "u"));
  if (before) return ORDINALS[before[1]!]!;
  const after = text.match(new RegExp(`(?:${words})[\\s_\\-–:]*(\\d{1,2})(?![\\p{L}\\d])`, "u"));
  return after ? Number(after[1]) : null;
}

/**
 * Most ETSEIB titles are "SUBJECT NAME (Examen …)". The Subject name can contain
 * kind words ("SISTEMES DE CONTROL NO LINEALS"), so an all-caps prefix before
 * the first parenthesis is dropped. Mixed-case prefixes ("Examen final (…)") stay.
 */
function withoutSubjectName(title: string): string {
  const open = title.indexOf("(");
  if (open <= 0) return title;
  const prefix = title.slice(0, open);
  return /\p{Lu}/u.test(prefix) && !/\p{Ll}/u.test(prefix) ? title.slice(open) : title;
}

function fold(text: string, { keepLines = false } = {}): string {
  const folded = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return keepLines
    ? folded.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).join("\n")
    : folded.replace(/\s+/g, " ").trim();
}
