import { acronymOf, foldForSearch } from "./search-text.js";

/**
 * How a Subject matched a `find_subjects` query, best first. The agent sees it
 * per result, so it can tell a sure hit ("code", "name") from a guess ("fuzzy").
 */
export const SUBJECT_MATCHES = ["code", "name", "acronym", "prefix", "words", "fragment", "fuzzy"] as const;
export type SubjectMatch = (typeof SUBJECT_MATCHES)[number];

/** Fuzzy matches are a fallback: only when the other tiers found fewer than this many Subjects… */
export const FUZZY_WHEN_FEWER_THAN = 5;
/** …and never more than this many of them. */
export const MAX_FUZZY_RESULTS = 10;

/**
 * One word of a name or query, folded. `num` is its value when it is a numeral
 * (arabic "2" or roman "II"), so "FÍSICA 1" and "FÍSICA I" compare equal and
 * "I" never matches "II". A bare "i" is also the Catalan "and", so it counts as
 * a numeral only at the end or before another numeral ("FÍSICA I",
 * "MÈTODES MATEMÀTICS I-II"), not in "ASTROFÍSICA I COSMOLOGIA".
 */
interface Token {
  text: string;
  num: number | null;
}

const TOKEN = /[\p{L}\p{N}]+/gu;
const ROMAN = /^(?=[ivx]+$)x{0,3}(ix|iv|v?i{0,3})$/;
const ROMAN_VALUE: Record<string, number> = { i: 1, v: 5, x: 10 };

/** The value of a lowercase Roman numeral (i–xxxix), or null. */
export function romanValue(text: string): number | null {
  if (!ROMAN.test(text)) return null;
  let total = 0;
  for (let k = 0; k < text.length; k++) {
    const v = ROMAN_VALUE[text[k]!]!;
    const next = ROMAN_VALUE[text[k + 1] ?? ""] ?? 0;
    total += v < next ? -v : v;
  }
  return total;
}

function tokensOf(text: string): Token[] {
  const words = foldForSearch(text).match(TOKEN) ?? [];
  const nums = words.map((w) => (/^\p{N}+$/u.test(w) ? Number(w) : romanValue(w)));
  return words.map((text, k) => {
    let num = nums[k] ?? null;
    if (text === "i" && k < words.length - 1 && nums[k + 1] == null) num = null;
    return { text, num };
  });
}

/** Names repeat across queries; tokenising each once keeps a query over ~10k Subjects cheap. */
const nameCache = new Map<string, { tokens: Token[]; acronym: string; length: number }>();

function preparedName(name: string) {
  let p = nameCache.get(name);
  if (!p) {
    const tokens = tokensOf(name);
    p = { tokens, acronym: acronymOf(name), length: tokens.reduce((n, t) => n + t.text.length, 0) };
    nameCache.set(name, p);
  }
  return p;
}

type Mode = "exact" | "prefix" | "suffix" | "infix";

/**
 * Two numerals compare by value. A numeral against a word compares whole text,
 * so "fisica i" doesn't match "FÍSICA DE L'IMPACTE" but still meets the "I" of
 * "ASTROFÍSICA I COSMOLOGIA". Otherwise by folded text, whole or in part.
 */
function tokenMatches(q: Token, n: Token, mode: Mode): boolean {
  if (q.num != null && n.num != null) return q.num === n.num;
  if (q.num != null || n.num != null) return q.text === n.text;
  switch (mode) {
    case "exact":
      return n.text === q.text;
    case "prefix":
      return n.text.startsWith(q.text);
    case "suffix":
      return n.text.endsWith(q.text);
    case "infix":
      return n.text.includes(q.text);
  }
}

/** Every query token matches a name token, in order, each at the start of the word. */
function matchesWordStarts(q: Token[], n: Token[]): boolean {
  let j = 0;
  for (const t of q) {
    while (j < n.length && !tokenMatches(t, n[j]!, "prefix")) j++;
    if (j === n.length) return false;
    j++;
  }
  return true;
}

/** The query's tokens appear as a contiguous run inside the name, like a substring that respects numerals. */
function matchesFragment(q: Token[], n: Token[]): boolean {
  if (q.length === 1) return n.some((t) => tokenMatches(q[0]!, t, "infix"));
  for (let start = 0; start + q.length <= n.length; start++) {
    const ok = q.every((t, k) =>
      tokenMatches(t, n[start + k]!, k === 0 ? "suffix" : k === q.length - 1 ? "prefix" : "exact"),
    );
    if (ok) return true;
  }
  return false;
}

/** Edits allowed per query word: none up to 3 letters, 1 for 4–6, 2 for longer. */
function editBudget(length: number): number {
  return length <= 3 ? 0 : length <= 6 ? 1 : 2;
}

/**
 * Damerau-Levenshtein distance (optimal string alignment: insert, delete,
 * substitute, swap two neighbours), or `max + 1` once it must exceed `max`.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2]! + 1);
      row.push(d);
      rowMin = Math.min(rowMin, d);
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = row;
  }
  return prev[b.length]!;
}

/**
 * Typo-tolerant word match: every query token matches a name token in order,
 * either at the start of the word or within its edit budget. Numerals never
 * bend ("I" is not a typo of "II"). Returns the total edits, or null.
 */
function fuzzyDistance(q: Token[], n: Token[], memo: Map<string, number>): number | null {
  let j = 0;
  let total = 0;
  for (const t of q) {
    const budget = t.num != null ? 0 : editBudget(t.text.length);
    let found = false;
    for (; j < n.length; j++) {
      const w = n[j]!;
      if (tokenMatches(t, w, "prefix")) {
        found = true;
      } else if (budget > 0 && t.num == null && w.num == null && Math.abs(t.text.length - w.text.length) <= budget) {
        // Names share words, so each (query word, name word) pair is measured once per query.
        const key = `${t.text}\u0000${w.text}`;
        let d = memo.get(key);
        if (d === undefined) memo.set(key, (d = editDistance(t.text, w.text, budget)));
        if (d <= budget) {
          total += d;
          found = true;
        }
      }
      if (found) break;
    }
    if (!found) return null;
    j++;
  }
  return total;
}

export interface PreparedQuery {
  code: string;
  tokens: Token[];
  compact: string;
  length: number;
  /** Edit distances already measured for this query. */
  memo: Map<string, number>;
}

export function prepareQuery(query: string): PreparedQuery {
  const tokens = tokensOf(query);
  return {
    code: query.trim().toLowerCase(),
    tokens,
    compact: tokens.map((t) => t.text).join(""),
    length: tokens.reduce((n, t) => n + t.text.length, 0),
    memo: new Map(),
  };
}

export interface SubjectScore {
  match: SubjectMatch;
  /** Edits a fuzzy match needed (0 for the other tiers). Fewer is better. */
  edits: number;
  /** Share of the name the query covers (0–1). A closer name is better. */
  coverage: number;
}

/** The best tier a Subject reaches for a query, without fuzzy matching. Null if none. */
export function strictMatch(q: PreparedQuery, code: string, name: string): SubjectScore | null {
  const n = preparedName(name);
  const score = (match: SubjectMatch): SubjectScore => ({ match, edits: 0, coverage: n.length ? Math.min(1, q.length / n.length) : 0 });
  if (q.code && code.toLowerCase() === q.code) return { ...score("code"), coverage: 1 };
  const qt = q.tokens;
  if (qt.length === 0) return null;
  if (qt.length === n.tokens.length && qt.every((t, k) => tokenMatches(t, n.tokens[k]!, "exact"))) return score("name");
  if (q.compact.length >= 2 && n.acronym === q.compact) return score("acronym");
  if (
    qt.length <= n.tokens.length &&
    qt.every((t, k) => tokenMatches(t, n.tokens[k]!, k === qt.length - 1 ? "prefix" : "exact"))
  ) {
    return score("prefix");
  }
  if (matchesWordStarts(qt, n.tokens)) return score("words");
  if (matchesFragment(qt, n.tokens)) return score("fragment");
  return null;
}

/** A typo-tolerant match, for Subjects that `strictMatch` rejected. Null if none. */
export function fuzzyMatch(q: PreparedQuery, name: string): SubjectScore | null {
  if (q.tokens.length === 0) return null;
  const n = preparedName(name);
  const edits = fuzzyDistance(q.tokens, n.tokens, q.memo);
  return edits == null ? null : { match: "fuzzy", edits, coverage: n.length ? Math.min(1, q.length / n.length) : 0 };
}

/**
 * Ranks Subjects for a query: by tier (code, name, acronym, prefix, words,
 * fragment, fuzzy), then fewer edits, closer name, more Exams, name, code.
 * Fuzzy matches are added only when the other tiers found fewer than
 * FUZZY_WHEN_FEWER_THAN, and at most MAX_FUZZY_RESULTS of them. `examCount`
 * is asked only for Subjects that matched.
 */
export function rankSubjects(
  subjects: { code: string; name: string }[],
  query: string,
  limit: number,
  examCount: (code: string) => number,
): { code: string; name: string; exam_count: number; match: SubjectMatch }[] {
  const q = prepareQuery(query);
  type Scored = { code: string; name: string; exam_count: number; score: SubjectScore };
  const scored = (s: { code: string; name: string }, score: SubjectScore): Scored => ({ ...s, exam_count: examCount(s.code), score });
  const strict: Scored[] = [];
  const rest: { code: string; name: string }[] = [];
  for (const subject of subjects) {
    const score = strictMatch(q, subject.code, subject.name);
    if (score) strict.push(scored(subject, score));
    else rest.push(subject);
  }
  strict.sort(compare);
  let ranked = strict;
  if (strict.length < FUZZY_WHEN_FEWER_THAN) {
    const fuzzy: Scored[] = [];
    for (const subject of rest) {
      const score = fuzzyMatch(q, subject.name);
      if (score) fuzzy.push(scored(subject, score));
    }
    ranked = [...strict, ...fuzzy.sort(compare).slice(0, MAX_FUZZY_RESULTS)];
  }
  return ranked.slice(0, limit).map(({ score, ...s }) => ({ ...s, match: score.match }));

  function compare(a: Scored, b: Scored): number {
    return (
      SUBJECT_MATCHES.indexOf(a.score.match) - SUBJECT_MATCHES.indexOf(b.score.match) ||
      a.score.edits - b.score.edits ||
      b.score.coverage - a.score.coverage ||
      b.exam_count - a.exam_count ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0)
    );
  }
}
