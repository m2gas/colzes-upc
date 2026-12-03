import { toExamRecord, type ExamRecord } from "./seed/exam-record.js";
import { foldForSearch } from "./store/search-text.js";
import { prepareQuery, romanValue, strictMatch } from "./store/subject-match.js";
import type { Store } from "./store/store.js";
import type { UpcommonsClient } from "./upcommons/client.js";

/** UPCommons' "Exàmens" community: every School's Exams, not only the seed's scope. */
export const EXAMS_COMMUNITY = "760da645-0fb8-4837-b010-47aff4d724ca";

export interface LiveLookupOptions {
  /** Give up on UPCommons after this long, retries included. Default 15 s. */
  timeoutMs?: number;
  /** Don't ask UPCommons again for the same folded query within this long. Default 15 minutes. */
  cooldownMs?: number;
  /** Discover page size. Default 100, the most UPCommons serves. */
  pageSize?: number;
}

// Measured live (ticket 14): one discover query with `query=` takes 1–3 s, two plus the throttle about 7 s.
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_COOLDOWN_MS = 15 * 60_000;
/** After a failed lookup, ask again sooner than after a good one (but never in a tight loop). */
const FAILED_COOLDOWN_MS = 60_000;
/** Shorter queries would match half of UPCommons. */
const MIN_QUERY_CHARS = 3;
/** The code query (second page) covers at most this many Subjects. */
const MAX_CODES = 5;

/** What a lookup did. */
export type LiveLookupOutcome =
  /** Asked UPCommons; `codes` are the Subjects it added Exams for. */
  | { state: "added"; codes: string[]; exams: number }
  /** Asked UPCommons; nothing new matched the query. */
  | { state: "none" }
  /** UPCommons failed, timed out or was unreachable; the index is unchanged. */
  | { state: "failed"; message: string }
  /** Didn't ask: the same query was looked up recently, or it is too short to search for. */
  | { state: "skipped" };

/**
 * `find_subjects`' fallback when the local index has nothing sure for a query
 * (ticket 14): asks UPCommons' discover API across the whole Exams community,
 * adds the Exams of Subjects whose name or code matches the query under the
 * local tiers (`strictMatch`), and says which Subjects it added. Metadata only:
 * it never downloads content.
 *
 * At most two requests per lookup, through the throttled client: the query by
 * course name, and, when that has more hits than one page, a query by the
 * matching Subjects' codes, so each added Subject gets all its Exams (up to one
 * page) rather than only those that ranked on the first page.
 */
export class LiveLookup {
  private readonly timeoutMs: number;
  private readonly cooldownMs: number;
  private readonly pageSize: number;
  /** Folded query → when it may be asked again. In memory: a restart may ask once more. */
  private readonly askedUntil = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<LiveLookupOutcome>>();
  /** Aborted when Colzes closes. */
  private readonly stopping: AbortSignal | undefined;

  constructor(
    private readonly store: Store,
    private readonly client: UpcommonsClient,
    options: LiveLookupOptions & { signal?: AbortSignal } = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.cooldownMs = options.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    this.pageSize = options.pageSize ?? 100;
    this.stopping = options.signal;
  }

  lookup(query: string): Promise<LiveLookupOutcome> {
    const key = foldForSearch(query);
    if (key.replace(/[^\p{L}\p{N}]/gu, "").length < MIN_QUERY_CHARS) return Promise.resolve({ state: "skipped" });
    const running = this.inFlight.get(key);
    if (running) return running;
    const now = Date.now();
    for (const [k, until] of this.askedUntil) if (until <= now) this.askedUntil.delete(k);
    if (this.askedUntil.has(key)) return Promise.resolve({ state: "skipped" });

    const run = this.ask(query).then((outcome) => {
      const wait = outcome.state === "failed" ? Math.min(FAILED_COOLDOWN_MS, this.cooldownMs) : this.cooldownMs;
      this.askedUntil.set(key, Date.now() + wait);
      this.inFlight.delete(key);
      return outcome;
    });
    this.inFlight.set(key, run);
    return run;
  }

  private async ask(query: string): Promise<LiveLookupOutcome> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = this.stopping ? AbortSignal.any([timeout, this.stopping]) : timeout;
    const prepared = prepareQuery(query);
    const matches = (r: ExamRecord) => r.subject !== null && strictMatch(prepared, r.subject.code, r.subject.name) !== null;

    let found: ExamRecord[];
    try {
      const search = (q: string) =>
        this.client.searchExams(
          { scope: EXAMS_COMMUNITY, page: 0, size: this.pageSize, query: q, signal },
          { priority: "interactive" },
        );
      const first = await search(courseQuery(query));
      found = first.items.map(toExamRecord).filter(matches);
      const codes = unique(found.map((r) => r.subject!.code));
      if (first.page.totalPages > 1 && codes.length > 0) {
        const wanted = new Set(codes.slice(0, MAX_CODES));
        const byCode = await search([...wanted].map((c) => `dc.audience.course:"${c}"`).join(" OR "));
        found = [...found, ...byCode.items.map(toExamRecord).filter((r) => r.subject && wanted.has(r.subject.code))];
      }
    } catch (err) {
      if (this.stopping?.aborted) throw err;
      const why = timeout.aborted ? `no answer within ${Math.round(this.timeoutMs / 1000)} s` : err instanceof Error ? err.message : String(err);
      return { state: "failed", message: why };
    }

    const fresh = new Map<string, ExamRecord>();
    for (const r of found) if (!fresh.has(r.id) && !this.store.getExam(r.id)) fresh.set(r.id, r);
    if (fresh.size === 0) return { state: "none" };
    const exams = this.store.addExams([...fresh.values()], { live: true });
    return { state: "added", codes: unique([...fresh.values()].map((r) => r.subject!.code)), exams };
  }
}

/**
 * The Solr query for Subjects named like `query`: a phrase search on the course
 * field (`dc.audience.course`, "NAME - CODE"). Checked against UPCommons
 * (ticket 14): the phrase matches whole words in order and ignores case and
 * accents, a bare code matches its Subject exactly, and plain full-text
 * (`query=Programació 1`) matches any word anywhere, over a thousand Exams.
 * Solr doesn't know "1" and "I" are the same numeral, so a query with numerals
 * also asks for the other spelling.
 */
export function courseQuery(query: string): string {
  // Inside a quoted phrase only `"` and `\` are special.
  const words = query.split(/[\s"\\]+/).filter(Boolean);
  const phrases = [words.join(" ")];
  const swapped = words.map((w, k) => otherNumeral(w, words[k + 1]));
  if (swapped.some((w, k) => w !== words[k])) phrases.push(swapped.join(" "));
  return phrases.map((p) => `dc.audience.course:"${p}"`).join(" OR ");
}

/**
 * "1" ↔ "I", "II" ↔ "2"… (1–39). A bare "i" is also the Catalan "and", so, as in
 * the local matcher, it counts as a numeral only last or before another numeral.
 */
function otherNumeral(word: string, next: string | undefined): string {
  const lower = word.toLowerCase();
  if (/^\d+$/.test(lower)) {
    const n = Number(lower);
    return n >= 1 && n <= 39 ? toRoman(n) : word;
  }
  const value = romanValue(lower);
  if (value === null) return word;
  if (lower === "i" && next !== undefined && !isNumeral(next)) return word;
  return String(value);
}

function isNumeral(word: string): boolean {
  return /^\d+$/.test(word) || romanValue(word.toLowerCase()) !== null;
}

function toRoman(n: number): string {
  const tens = ["", "X", "XX", "XXX"][Math.floor(n / 10)]!;
  const ones = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"][n % 10]!;
  return tens + ones;
}

function unique<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}
