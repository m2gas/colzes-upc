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
const ROMAN_VALUE: Record<string, number> = { i: 1, v: 5, x: 10 };
/** Dropped in common UPC master acronyms ("Màster Universitari en Enginyeria Industrial" → MEI). */
const MASTER_UNIVERSITARI = new Set(["universitari", "universitario"]);

/** The value of a lowercase Roman numeral (i–xxxix), or null. */
export function romanValue(text: string): number | null {
  if (!ROMAN_NUMERAL.test(text)) return null;
  let total = 0;
  for (let k = 0; k < text.length; k++) {
    const v = ROMAN_VALUE[text[k]!]!;
    const next = ROMAN_VALUE[text[k + 1] ?? ""] ?? 0;
    total += v < next ? -v : v;
  }
  return total;
}

/**
 * Acronyms students use for a name, from the initials of its significant words:
 * "ESTRUCTURES DE DADES I ALGORISMES" → ["eda"]. For "Màster Universitari …",
 * also includes the common shorter form dropping "universitari" ("MÀSTER
 * UNIVERSITARI EN ENGINYERIA INDUSTRIAL" → ["muei", "mei"]). Stopwords, numbers
 * and roman numerals are skipped ("MÈTODES MATEMÀTICS I-II" → ["mm"]).
 */
export function acronymsOf(name: string): string[] {
  const words = foldForSearch(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !ACRONYM_STOPWORDS.has(w) && !/^\p{N}+$/u.test(w) && !ROMAN_NUMERAL.test(w));
  if (words.length < 2) return [];
  const out = [words.map((w) => w[0]).join("")];
  if (words[0] === "master" && MASTER_UNIVERSITARI.has(words[1]!) && words.length >= 3) {
    out.push(words.filter((_, i) => i !== 1).map((w) => w[0]).join(""));
  }
  return out;
}

/**
 * The primary acronym students use for a name, or "" when fewer than two
 * initials remain, since a one-letter acronym would match too much.
 */
export function acronymOf(name: string): string {
  return acronymsOf(name)[0] ?? "";
}

/** How well a name matches a query: by acronym, by a fragment of the name, or not at all. */
export const NameMatch = { None: 0, Fragment: 1, Acronym: 2 } as const;
export type NameMatch = (typeof NameMatch)[keyof typeof NameMatch];

/**
 * Matches a user query against a name (Subject, Degree Plan, School): the query
 * is its acronym ("EDA", "e.d.a.", "MEI"), acronym + plan year ("GETI 2022"),
 * or a fragment of it, ignoring case and accents.
 */
export function matchName(name: string, query: string): NameMatch {
  // SQL filters call this once per tagged row (tens of thousands with every
  // School) but with only a few hundred distinct names: answer repeats from memory.
  const memo = memoFor(query);
  let match = memo.names.get(name);
  if (match === undefined) {
    match = matchFolded(name, memo);
    memo.names.set(name, match);
  }
  return match;
}

interface ParsedNameQuery {
  folded: string;
  compact: string;
  withYear: { base: string; baseCompact: string; year: string } | null;
  names: Map<string, NameMatch>;
}

/** Splits an optional trailing 4-digit plan year ("geti 2022", "geti (pla 2022)", "geti2022") from a folded query. */
function parseNameWithYear(folded: string): { base: string; baseCompact: string; year: string } | null {
  const m = folded.match(/^(.*?)(?:[\s(\[-]+(?:(?:pla|plan)\s+)?|(?<=\p{L}))(\d{4})\)?$/u);
  if (!m) return null;
  const base = m[1]!.trim();
  if (!base) return null;
  return { base, baseCompact: base.replace(/[^\p{L}\p{N}]+/gu, ""), year: m[2]! };
}

function hasYearToken(foldedName: string, year: string): boolean {
  return foldedName.match(/\p{N}+/gu)?.includes(year) ?? false;
}

function matchFolded(name: string, q: ParsedNameQuery): NameMatch {
  if (!q.folded) return NameMatch.None;
  const acronyms = acronymsOf(name);
  if (q.compact.length >= 2 && acronyms.includes(q.compact)) return NameMatch.Acronym;
  const foldedName = foldForSearch(name);
  if (q.withYear && q.withYear.baseCompact.length >= 2 && acronyms.includes(q.withYear.baseCompact) && hasYearToken(foldedName, q.withYear.year)) {
    return NameMatch.Acronym;
  }
  if (foldedName.includes(q.folded)) return NameMatch.Fragment;
  if (q.withYear && q.withYear.base.length >= 2 && foldedName.includes(q.withYear.base) && hasYearToken(foldedName, q.withYear.year)) {
    return NameMatch.Fragment;
  }
  return NameMatch.None;
}

/** The most recent queries' answers; bounded, since queries come from users. */
const MATCH_MEMO_QUERIES = 32;
const matchMemo = new Map<string, ParsedNameQuery>();

function memoFor(query: string): ParsedNameQuery {
  let memo = matchMemo.get(query);
  if (memo) {
    // Most recently used last, so the oldest query is the first to go.
    matchMemo.delete(query);
  } else {
    const folded = foldForSearch(query);
    memo = {
      folded,
      compact: folded.replace(/[^\p{L}\p{N}]+/gu, ""),
      withYear: parseNameWithYear(folded),
      names: new Map(),
    };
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

/**
 * True when the text contains at least one of the words (accent- and case-insensitive).
 * Folds the text in one pass and scans tokens directly, short-circuiting on the
 * first hit instead of building character offset maps.
 */
export function containsAnyWord(text: string, words: SearchWord[]): boolean {
  if (!text || words.length === 0) return false;
  const tokens = foldForSearch(text).match(TOKEN);
  if (!tokens) return false;
  for (let t = 0; t < tokens.length; t++) {
    for (const w of words) {
      const n = w.tokens.length;
      if (t + n > tokens.length) continue;
      let hit = true;
      for (let k = 0; k < n; k++) {
        const tok = tokens[t + k]!;
        const q = w.tokens[k]!;
        if (k === n - 1 && w.prefix ? !tok.startsWith(q) : tok !== q) {
          hit = false;
          break;
        }
      }
      if (hit) return true;
    }
  }
  return false;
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
