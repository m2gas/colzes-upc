/**
 * Title parser: what an Exam's UPCommons title says about its kind, its number
 * ("Partial 2") and whether it includes solutions. Pure; the original title is
 * always kept next to these fields, so a wrong or missing guess stays visible.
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

export function parseTitle(title: string): ParsedTitle {
  const text = fold(withoutSubjectName(title));
  const includesSolutions = has(text, "solucio|solucion|solution") && !has(text, "sense solu|sin solu|without solu");

  // A bundle of several Exams ("Recull d'exàmens 2007-2013") has no single kind.
  if (has(text, "recull")) return { kind: "unknown", sequence: null, includesSolutions };

  // Order matters: "Examen final de reavaluació" is a Resit, "Examen parcial_Quiz" a Quiz.
  if (has(text, "reava|reevalua|resit")) return { kind: "resit", sequence: null, includesSolutions };
  if (has(text, "quiz|control")) return { kind: "quiz", sequence: numberOf(text, "quiz|control"), includesSolutions };
  if (has(text, "parcial|partial")) return { kind: "partial", sequence: numberOf(text, "parcial|partial"), includesSolutions };
  if (has(text, "final(?!\\p{L})")) return { kind: "final", sequence: null, includesSolutions };
  return { kind: "unknown", sequence: null, includesSolutions };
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

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}
