/**
 * Folds text for matching user queries against Subject names (and later Exam
 * titles): case-insensitive, accent-insensitive ("fisica i" matches "FÍSICA I"),
 * and the Catalan middle dot is dropped ("intel·ligent" matches "intelligent").
 * Every query path goes through here.
 */
export function foldForSearch(text: string): string {
  return text
    .normalize("NFKD") // NFKD also splits "ŀ" (l with middle dot) into "l·"
    .replace(/\p{M}/gu, "")
    .replace(/[·•]/g, "")
    .toLocaleLowerCase("ca")
    .replace(/\s+/g, " ")
    .trim();
}

/** Catalan/Spanish/English function words, plus "pla"/"plan", skipped when deriving acronyms. */
const ACRONYM_STOPWORDS = new Set([
  "a", "al", "als", "amb", "an", "and", "con", "d", "de", "del", "dels", "el", "els", "en", "for", "i", "in",
  "l", "la", "las", "les", "lo", "los", "o", "of", "para", "per", "pla", "plan", "the", "to", "u", "y",
]);
const ROMAN_NUMERAL = /^(?=[ivx]+$)x{0,3}(ix|iv|v?i{0,3})$/;

/**
 * The acronym students use for a name, from the initials of its significant
 * words: "ESTRUCTURES DE DADES I ALGORISMES" → "eda". UPCommons has no acronym
 * field, so this is derived. Stopwords, numbers and roman numerals are skipped
 * ("MÈTODES MATEMÀTICS I-II" → "mm"). Returns "" when fewer than two initials
 * remain, since a one-letter acronym would match too much.
 */
export function acronymOf(name: string): string {
  const initials = foldForSearch(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !ACRONYM_STOPWORDS.has(w) && !/^\p{N}+$/u.test(w) && !ROMAN_NUMERAL.test(w))
    .map((w) => w[0]);
  return initials.length >= 2 ? initials.join("") : "";
}

/** How well a name matches a query: by acronym, by a fragment of the name, or not at all. */
export const NameMatch = { None: 0, Fragment: 1, Acronym: 2 } as const;
export type NameMatch = (typeof NameMatch)[keyof typeof NameMatch];

/**
 * Matches a user query against a name (Subject, Degree Plan, School): the query
 * is its acronym ("EDA", "e.d.a.") or a fragment of it, ignoring case and accents.
 */
export function matchName(name: string, query: string): NameMatch {
  const q = foldForSearch(query);
  if (!q) return NameMatch.None;
  const compact = q.replace(/[^\p{L}\p{N}]+/gu, "");
  if (compact.length >= 2 && acronymOf(name) === compact) return NameMatch.Acronym;
  return foldForSearch(name).includes(q) ? NameMatch.Fragment : NameMatch.None;
}
