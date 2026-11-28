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
  // SQL filters call this once per tagged row (tens of thousands with every
  // School) but with only a few hundred distinct names: answer repeats from memory.
  const memo = memoFor(query);
  let match = memo.names.get(name);
  if (match === undefined) {
    match = matchFolded(name, memo.folded, memo.compact);
    memo.names.set(name, match);
  }
  return match;
}

function matchFolded(name: string, q: string, compact: string): NameMatch {
  if (!q) return NameMatch.None;
  if (compact.length >= 2 && acronymOf(name) === compact) return NameMatch.Acronym;
  return foldForSearch(name).includes(q) ? NameMatch.Fragment : NameMatch.None;
}

/** The most recent queries' answers; bounded, since queries come from users. */
const MATCH_MEMO_QUERIES = 32;
const matchMemo = new Map<string, { folded: string; compact: string; names: Map<string, NameMatch> }>();

function memoFor(query: string) {
  let memo = matchMemo.get(query);
  if (memo) {
    // Most recently used last, so the oldest query is the first to go.
    matchMemo.delete(query);
  } else {
    const folded = foldForSearch(query);
    memo = { folded, compact: folded.replace(/[^\p{L}\p{N}]+/gu, ""), names: new Map() };
    if (matchMemo.size >= MATCH_MEMO_QUERIES) matchMemo.delete(matchMemo.keys().next().value!);
  }
  matchMemo.set(query, memo);
  return memo;
}

/** One word of a search query, folded and split the way the full-text index splits text. */
export interface SearchWord {
  /** Folded tokens of the word: "d'incerteses" → ["d", "incerteses"]. Matched as a phrase. */
  tokens: string[];
  /** The word ended in "*": its last token matches as a prefix. */
  prefix: boolean;
}

const TOKEN = /[\p{L}\p{N}]+/gu;

/**
 * Splits a plain keyword query into words. Everything that isn't a letter or a
 * digit separates tokens, so no character can act as FTS5 syntax; a trailing
 * "*" asks for prefix matching. Words with no letters or digits are dropped.
 */
export function searchWords(query: string): SearchWord[] {
  return query
    .split(/\s+/)
    .map((raw) => ({ tokens: foldForSearch(raw).match(TOKEN) ?? [], prefix: /[\p{L}\p{N}]\*+$/u.test(raw) }))
    .filter((w) => w.tokens.length > 0);
}

/** The FTS5 MATCH expression for some words: every word must appear (each as a quoted phrase). */
export function ftsMatchExpression(words: SearchWord[]): string {
  return words.map((w) => `"${w.tokens.join(" ")}"${w.prefix ? "*" : ""}`).join(" ");
}

/**
 * Folds text with foldForSearch one character at a time, remembering where
 * each folded character came from, so matches in folded text map back to the
 * original wording. Whitespace is kept (as single spaces) so words stay apart.
 */
function foldWithOffsets(text: string): { folded: string; origin: number[] } {
  let folded = "";
  const origin: number[] = [];
  let i = 0;
  for (const ch of text) {
    const f = /\s/u.test(ch) ? " " : foldForSearch(ch);
    for (let k = 0; k < f.length; k++) origin.push(i);
    folded += f;
    i += ch.length;
  }
  origin.push(text.length);
  return { folded, origin };
}

/** Spans of the original text (start, end, which word) whose tokens match one of the words. */
function matchSpans(text: string, words: SearchWord[]): { start: number; end: number; word: number }[] {
  const { folded, origin } = foldWithOffsets(text);
  const tokens = [...folded.matchAll(TOKEN)].map((m) => ({ text: m[0], start: m.index, end: m.index + m[0].length }));
  const spans: { start: number; end: number; word: number }[] = [];
  for (let t = 0; t < tokens.length; t++) {
    words.forEach((w, word) => {
      const n = w.tokens.length;
      if (t + n > tokens.length) return;
      const hit = w.tokens.every((q, k) =>
        k === n - 1 && w.prefix ? tokens[t + k]!.text.startsWith(q) : tokens[t + k]!.text === q,
      );
      if (hit) spans.push({ start: origin[tokens[t]!.start]!, end: origin[tokens[t + n - 1]!.end]!, word });
    });
  }
  return spans.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** True when the text contains at least one of the words (accent- and case-insensitive). */
export function containsAnyWord(text: string, words: SearchWord[]): boolean {
  return matchSpans(text, words).length > 0;
}

const SNIPPET_CHARS = 200;
const SNIPPET_LEAD = 60;

/**
 * A short excerpt of `text` in its original wording around the matches, with
 * every matched word in **bold**. Picks the stretch holding the most distinct
 * query words. Returns the start of the text when nothing matches.
 */
export function snippetOf(text: string, words: SearchWord[]): string {
  const spans = matchSpans(text, words);
  let from = 0;
  if (spans.length > 0) {
    let best = -1;
    for (const s of spans) {
      const inWindow = new Set(spans.filter((o) => o.start >= s.start && o.end <= s.start + SNIPPET_CHARS - SNIPPET_LEAD).map((o) => o.word));
      if (inWindow.size > best) {
        best = inWindow.size;
        from = s.start;
      }
    }
    from = Math.max(0, from - SNIPPET_LEAD);
  }
  // Snap to word boundaries.
  if (from > 0) {
    const space = text.slice(from).search(/\s/);
    if (space >= 0 && space < SNIPPET_LEAD) from += space + 1;
  }
  let to = Math.min(text.length, from + SNIPPET_CHARS);
  if (to < text.length) {
    const lastSpace = text.slice(from, to).search(/\s\S*$/);
    if (lastSpace > SNIPPET_CHARS / 2) to = from + lastSpace;
  }

  let out = "";
  let at = from;
  for (const s of spans) {
    if (s.start < at || s.end > to) continue;
    out += text.slice(at, s.start) + "**" + text.slice(s.start, s.end) + "**";
    at = s.end;
  }
  out += text.slice(at, to);
  out = out.replace(/\s+/g, " ").trim();
  return `${from > 0 ? "…" : ""}${out}${to < text.length ? "…" : ""}`;
}
