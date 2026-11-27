import { VERSION } from "../version.js";
import type { DSpaceItem, ExamSearchPage } from "./types.js";

/**
 * The only module that talks to UPCommons (DSpace 8.2 REST API).
 *
 * Everything else in Colzes depends on this narrow interface, so tests swap the
 * base URL for a local stub and a future hosted variant can swap content access
 * (ADR 0001). Add new UPCommons calls here as methods; keep them thin.
 */
export interface UpcommonsClient {
  /** One page of Exams (items with `f.type=Examen`) inside a community or collection. */
  searchExams(params: SearchExamsParams): Promise<ExamSearchPage>;
}

export interface SearchExamsParams {
  /** Community or collection UUID to search within. */
  scope: string;
  /** Zero-based page number. */
  page: number;
  /** Page size; UPCommons caps it at 100. */
  size: number;
  /** DSpace sort, e.g. `dc.date.accessioned,DESC`. Omitted = UPCommons' default order. */
  sort?: string;
}

export const DEFAULT_UPCOMMONS_API = "https://upcommons.upc.edu/server/api";

export const USER_AGENT = `colzes/${VERSION} (unofficial student-made UPC Exams MCP server; https://www.npmjs.com/package/colzes)`;

export interface HttpUpcommonsClientOptions {
  /** API root, e.g. `https://upcommons.upc.edu/server/api`. */
  baseUrl?: string;
  /** Minimum pause after one response before the next request. Default 500 ms (at most 2 requests/second). */
  minIntervalMs?: number;
  /** Retries after the first attempt on network errors, 429 and 5xx. Default 4. */
  maxRetries?: number;
  /** First backoff delay; doubles on each retry (capped at 30 s). Default 1000 ms. */
  backoffBaseMs?: number;
  userAgent?: string;
}

export class UpcommonsError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "UpcommonsError";
  }
}

export function createHttpUpcommonsClient(options: HttpUpcommonsClientOptions = {}): UpcommonsClient {
  const http = new PoliteHttp(options);
  return {
    async searchExams({ scope, page, size, sort }) {
      const body = (await http.getJson("discover/search/objects", {
        scope,
        "f.type": "Examen,equals",
        page: String(page),
        size: String(size),
        ...(sort ? { sort } : {}),
      })) as DiscoverResponse;
      const result = body._embedded?.searchResult;
      if (!result?.page) throw new UpcommonsError("Unexpected discover/search response shape");
      const items = (result._embedded?.objects ?? [])
        .map((o) => o._embedded?.indexableObject)
        .filter((i): i is DSpaceItem => i !== undefined);
      return { items, page: result.page };
    },
  };
}

interface DiscoverResponse {
  _embedded?: {
    searchResult?: {
      page?: ExamSearchPage["page"];
      _embedded?: { objects?: { _embedded?: { indexableObject?: DSpaceItem } }[] };
    };
  };
}

const MAX_BACKOFF_MS = 30_000;

type AttemptOutcome =
  | { ok: true; body: unknown }
  | { ok: false; retryable: boolean; retryAfterMs?: number; error: UpcommonsError };

/** Throttled, retrying HTTP with a descriptive user-agent. Requests are serialised, one in flight at a time. */
class PoliteHttp {
  private readonly baseUrl: string;
  private readonly minIntervalMs: number;
  private readonly maxRetries: number;
  private readonly backoffBaseMs: number;
  private readonly userAgent: string;
  private lastFinish = -Infinity;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(o: HttpUpcommonsClientOptions) {
    this.baseUrl = (o.baseUrl ?? DEFAULT_UPCOMMONS_API).replace(/\/+$/, "") + "/";
    this.minIntervalMs = o.minIntervalMs ?? 500;
    this.maxRetries = o.maxRetries ?? 4;
    this.backoffBaseMs = o.backoffBaseMs ?? 1000;
    this.userAgent = o.userAgent ?? USER_AGENT;
  }

  getJson(path: string, query: Record<string, string>): Promise<unknown> {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const run = () => this.fetchWithRetry(url);
    const result = this.queue.then(run, run);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async fetchWithRetry(url: URL): Promise<unknown> {
    for (let attempt = 0; ; attempt++) {
      await this.waitForSlot();
      const outcome = await this.attempt(url);
      this.lastFinish = performance.now();
      if (outcome.ok) return outcome.body;
      if (!outcome.retryable || attempt >= this.maxRetries) throw outcome.error;
      const backoff = Math.min(this.backoffBaseMs * 2 ** attempt, MAX_BACKOFF_MS);
      await sleep(Math.max(backoff, outcome.retryAfterMs ?? 0));
    }
  }

  private async attempt(url: URL): Promise<AttemptOutcome> {
    let res: Response;
    try {
      res = await fetch(url, { headers: { "User-Agent": this.userAgent, Accept: "application/json" } });
    } catch (err) {
      return { ok: false, retryable: true, error: new UpcommonsError(`Could not reach UPCommons: ${String(err)}`) };
    }
    if (res.ok) return { ok: true, body: await res.json() };
    await res.body?.cancel();
    return {
      ok: false,
      retryable: res.status === 429 || res.status >= 500,
      retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
      error: new UpcommonsError(`UPCommons answered ${res.status} for ${url.pathname}`, res.status),
    };
  }

  private async waitForSlot(): Promise<void> {
    const wait = this.lastFinish + this.minIntervalMs - performance.now();
    if (wait > 0) await sleep(wait);
  }
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.min(seconds * 1000, MAX_BACKOFF_MS);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.min(Math.max(date - Date.now(), 0), MAX_BACKOFF_MS);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
