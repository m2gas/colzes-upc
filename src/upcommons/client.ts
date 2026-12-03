import { VERSION } from "../version.js";
import type { DSpaceBitstream, DSpaceBundle, DSpaceItem, ExamSearchPage } from "./types.js";

/** Traffic lane for UPCommons requests: interactive jumps ahead of auth, which jumps ahead of background. */
export type RequestPriority = "interactive" | "auth" | "background";

export interface RequestOptions {
  /** Traffic lane; defaults to `"background"` so background/bulk callers stay serialized at `minIntervalMs`. */
  priority?: RequestPriority;
  /** Gives up (while waiting in the queue, in flight, or retrying) once aborted; rejects with the signal's reason. */
  signal?: AbortSignal;
}

/**
 * The only module that talks to UPCommons (DSpace 8.2 REST API).
 *
 * Everything else in Colzes depends on this narrow interface, so tests swap the
 * base URL for a local stub and a future hosted variant can swap content access
 * (ADR 0001). Add new UPCommons calls here as methods; keep them thin.
 */
export interface UpcommonsClient {
  /** One page of Exams (items with `f.type=Examen`) inside a community or collection, optionally matching a query. */
  searchExams(params: SearchExamsParams, options?: RequestOptions): Promise<ExamSearchPage>;
  /** An item's files per bundle: ORIGINAL (the PDF), TEXT (UPCommons' extracted text), THUMBNAIL, LICENSE… One request. */
  listFiles(itemId: string, options?: RequestOptions): Promise<ExamFiles>;
  /**
   * A file's content. Restricted content without a session fails with an
   * `UpcommonsError` whose status is 401 (or 403).
   */
  downloadBitstream(bitstreamId: string, options?: RequestOptions): Promise<BitstreamContent>;
  /**
   * Exchanges a live session token for a fresh 30-minute one (DSpace: POST
   * `authn/login` with the current bearer token and a CSRF token). Fails with
   * status 401 when UPCommons no longer accepts `token`.
   */
  renewSession(token: string): Promise<string>;
  /**
   * Whether UPCommons accepts `token` as a live session (DSpace: GET
   * `authn/status` with the bearer token). `colzes login` checks a captured
   * token with it before storing it.
   */
  sessionStatus(token: string): Promise<{ authenticated: boolean }>;
  /**
   * Ends the session at UPCommons (DSpace: POST `authn/logout` with the bearer
   * token and a CSRF token), so `token` stops working. Fails with status 401
   * when UPCommons already doesn't accept it.
   */
  logout(token: string): Promise<void>;
}

/**
 * Where the client gets the student's session token (`Session` implements it).
 * The token is sent as `Authorization: Bearer` on every request while usable.
 */
export interface SessionAuth {
  /** The token to send now, or undefined for anonymous requests. */
  bearer(): string | undefined;
  /** UPCommons answered 401 to a request that carried `token`. */
  rejected(token: string): void;
}

export interface BitstreamContent {
  bytes: Uint8Array;
  /** As UPCommons sent it, e.g. `application/pdf;charset=UTF-8`. */
  contentType: string | null;
}

/** An Exam's files by bundle name. */
export type ExamFiles = Map<string, DSpaceBitstream[]>;

export interface SearchExamsParams {
  /** Community or collection UUID to search within. */
  scope: string;
  /** Zero-based page number. */
  page: number;
  /** Page size; UPCommons caps it at 100. */
  size: number;
  /** DSpace sort, e.g. `dc.date.accessioned,DESC`. Omitted = UPCommons' default order (relevance when there's a query). */
  sort?: string;
  /** Solr query, e.g. `dc.audience.course:"programació 1"`. Omitted = every Exam in the scope. */
  query?: string;
  /** Gives up (no more attempts or retries) once aborted; the call then rejects with the signal's reason. */
  signal?: AbortSignal;
  /** Optional priority override; `options.priority` takes precedence when both are passed. */
  priority?: RequestPriority;
}

export const DEFAULT_UPCOMMONS_API = "https://upcommons.upc.edu/server/api";

export const USER_AGENT = `colzes/${VERSION} (unofficial student-made UPC Exams MCP server; https://www.npmjs.com/package/colzes)`;

export interface HttpUpcommonsClientOptions {
  /** API root, e.g. `https://upcommons.upc.edu/server/api`. */
  baseUrl?: string;
  /** Minimum pause after one response before the next background/auth request. Default 500 ms (at most 2 requests/second). */
  minIntervalMs?: number;
  /** Maximum concurrent in-flight interactive requests. Default 2. */
  interactiveConcurrency?: number;
  /** Minimum start-to-start spacing for interactive requests (capped by `minIntervalMs` when lower). Default 250 ms. */
  interactiveIntervalMs?: number;
  /** Retries after the first attempt on network errors, 429 and 5xx. Default 4. */
  maxRetries?: number;
  /** First backoff delay; doubles on each retry (capped at 30 s). Default 1000 ms. */
  backoffBaseMs?: number;
  userAgent?: string;
  /** The student's session; omitted = every request is anonymous. */
  session?: SessionAuth;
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
    async searchExams({ scope, page, size, sort, query, signal: paramSignal, priority: paramPriority }, reqOptions) {
      const body = (await http.getJson(
        "discover/search/objects",
        {
          scope,
          "f.type": "Examen,equals",
          page: String(page),
          size: String(size),
          ...(sort ? { sort } : {}),
          ...(query ? { query } : {}),
        },
        {
          priority: reqOptions?.priority ?? paramPriority ?? "background",
          signal: mergeSignals(paramSignal, reqOptions?.signal),
        },
      )) as DiscoverResponse;
      const result = body._embedded?.searchResult;
      if (!result?.page) throw new UpcommonsError("Unexpected discover/search response shape");
      const items = (result._embedded?.objects ?? [])
        .map((o) => o._embedded?.indexableObject)
        .filter((i): i is DSpaceItem => i !== undefined);
      return { items, page: result.page };
    },

    async listFiles(itemId, reqOptions) {
      // Embedding the files saves one request per bundle.
      const body = (await http.getJson(
        `core/items/${encodeURIComponent(itemId)}/bundles`,
        { embed: "bitstreams" },
        { priority: reqOptions?.priority ?? "background", signal: reqOptions?.signal },
      )) as Embedded<"bundles", DSpaceBundle>;
      const files: ExamFiles = new Map();
      for (const bundle of embedded(body, "bundles")) files.set(bundle.name, embedded(bundle._embedded?.bitstreams ?? {}, "bitstreams"));
      return files;
    },

    downloadBitstream(bitstreamId, reqOptions) {
      return http.getBytes(`core/bitstreams/${encodeURIComponent(bitstreamId)}/content`, {
        priority: reqOptions?.priority ?? "background",
        signal: reqOptions?.signal,
      });
    },

    async renewSession(token) {
      const csrf = await fetchCsrf(http);
      return http.send("authn/login", {
        method: "POST",
        accept: "application/json",
        anonymous: true,
        priority: "auth",
        headers: { Authorization: `Bearer ${token}`, ...csrfHeaders(csrf) },
        read: async (res) => {
          await res.body?.cancel();
          const fresh = res.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
          if (!fresh) throw new UpcommonsError("UPCommons renewed the session but sent no token");
          return fresh;
        },
      });
    },

    async sessionStatus(token) {
      try {
        return await http.send("authn/status", {
          accept: "application/json",
          anonymous: true,
          priority: "auth",
          headers: { Authorization: `Bearer ${token}` },
          read: async (res) => ({ authenticated: ((await res.json()) as { authenticated?: unknown }).authenticated === true }),
        });
      } catch (err) {
        // DSpace may answer an unusable token with 401 rather than `authenticated: false`.
        if (err instanceof UpcommonsError && err.status === 401) return { authenticated: false };
        throw err;
      }
    },

    async logout(token) {
      const csrf = await fetchCsrf(http);
      await http.send("authn/logout", {
        method: "POST",
        accept: "application/json",
        anonymous: true,
        priority: "auth",
        headers: { Authorization: `Bearer ${token}`, ...csrfHeaders(csrf) },
        read: async (res) => void (await res.body?.cancel()),
      });
    },
  };
}

interface Csrf {
  value: string;
  cookie: string;
}

/**
 * DSpace refuses state-changing requests without the CSRF token from
 * `security/csrf`, sent back both as a header and as its cookie. Fetched fresh
 * for every such request (renewal, logout): they are rare.
 */
function fetchCsrf(http: PoliteHttp): Promise<Csrf> {
  return http.send("security/csrf", {
    accept: "application/json",
    anonymous: true,
    priority: "auth",
    read: async (res) => {
      await res.body?.cancel();
      const value = res.headers.get(CSRF_RESPONSE_HEADER);
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0]!.trim())
        .filter(Boolean)
        .join("; ");
      if (!value) throw new UpcommonsError("UPCommons sent no CSRF token");
      return { value, cookie };
    },
  });
}

function csrfHeaders(csrf: Csrf): Record<string, string> {
  return { "X-XSRF-TOKEN": csrf.value, ...(csrf.cookie ? { Cookie: csrf.cookie } : {}) };
}

const CSRF_RESPONSE_HEADER = "DSPACE-XSRF-TOKEN";

type Embedded<K extends string, T> = { _embedded?: { [key in K]?: T[] } };

function embedded<K extends string, T>(body: Embedded<K, T>, key: K): T[] {
  const list = body._embedded?.[key];
  if (!Array.isArray(list)) throw new UpcommonsError(`Unexpected ${key} response shape`);
  return list;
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

type AttemptOutcome<T> =
  | { ok: true; body: T }
  | { ok: false; retryable: boolean; retryAfterMs?: number; error: UpcommonsError; sentToken?: string };

interface RequestSpec<T> {
  method?: "GET" | "POST";
  query?: Record<string, string>;
  accept: string;
  headers?: Record<string, string>;
  /** Don't add the session's token (requests that set their own, like renewal). */
  anonymous?: boolean;
  /** Traffic lane; defaults to `"background"`. */
  priority?: RequestPriority;
  /** Stop waiting, attempting and retrying once aborted. */
  signal?: AbortSignal;
  read: (res: Response) => Promise<T>;
}

const PRIORITY_ORDER: readonly RequestPriority[] = ["interactive", "auth", "background"];

interface SlotWaiter {
  priority: RequestPriority;
  signal: AbortSignal | undefined;
  resolve: (release: () => void) => void;
  cleanup: () => void;
}

/**
 * Throttled, retrying HTTP with a descriptive user-agent and priority lanes.
 *
 * Interactive requests run up to `interactiveConcurrency` in flight (default 2)
 * with `interactiveIntervalMs` start-to-start (`lastStart`) spacing (default
 * 250 ms, capped by `minIntervalMs`). Auth and background requests stay
 * strictly serialized (1 in flight) and wait at least `minIntervalMs` (default
 * 500 ms) after the previous request finished, so bulk/background traffic never
 * compresses its server-observed gap after a slow TCP/TLS handshake.
 */
class PoliteHttp {
  private readonly baseUrl: string;
  private readonly minIntervalMs: number;
  private readonly interactiveConcurrency: number;
  private readonly interactiveIntervalMs: number;
  private readonly maxRetries: number;
  private readonly backoffBaseMs: number;
  private readonly userAgent: string;
  private readonly session: SessionAuth | undefined;
  private inFlight = 0;
  private lastStart = -Infinity;
  private lastFinish = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly queues: Record<RequestPriority, SlotWaiter[]> = {
    interactive: [],
    auth: [],
    background: [],
  };

  constructor(o: HttpUpcommonsClientOptions) {
    this.baseUrl = (o.baseUrl ?? DEFAULT_UPCOMMONS_API).replace(/\/+$/, "") + "/";
    this.minIntervalMs = Math.max(0, o.minIntervalMs ?? 500);
    this.interactiveConcurrency = Math.max(1, Math.floor(o.interactiveConcurrency ?? 2));
    this.interactiveIntervalMs = Math.max(0, Math.min(o.interactiveIntervalMs ?? 250, this.minIntervalMs));
    this.maxRetries = o.maxRetries ?? 4;
    this.backoffBaseMs = o.backoffBaseMs ?? 1000;
    this.userAgent = o.userAgent ?? USER_AGENT;
    this.session = o.session;
  }

  getJson(path: string, query: Record<string, string> = {}, options: RequestOptions = {}): Promise<unknown> {
    return this.send(path, {
      query,
      accept: "application/json",
      read: (res) => res.json(),
      priority: options.priority,
      signal: options.signal,
    });
  }

  getBytes(path: string, options: RequestOptions = {}): Promise<BitstreamContent> {
    return this.send(path, {
      accept: "*/*",
      priority: options.priority,
      signal: options.signal,
      read: async (res) => ({ bytes: new Uint8Array(await res.arrayBuffer()), contentType: res.headers.get("content-type") }),
    });
  }

  send<T>(path: string, spec: RequestSpec<T>): Promise<T> {
    const url = new URL(path, this.baseUrl);
    for (const [k, v] of Object.entries(spec.query ?? {})) url.searchParams.set(k, v);
    return this.fetchWithRetry(url, spec);
  }

  private async fetchWithRetry<T>(url: URL, spec: RequestSpec<T>): Promise<T> {
    const priority = spec.priority ?? "background";
    let reasked = false;
    for (let attempt = 0; ; attempt++) {
      spec.signal?.throwIfAborted();
      const release = await this.acquireSlot(priority, spec.signal);
      let outcome: AttemptOutcome<T>;
      try {
        spec.signal?.throwIfAborted();
        outcome = await this.attempt(url, spec);
      } finally {
        release();
      }
      if (outcome.ok) return outcome.body;
      if (outcome.error.status === 401 && outcome.sentToken && !reasked) {
        // UPCommons no longer accepts the session. Drop it and ask once more
        // without it: open-access content and metadata don't need one.
        this.session?.rejected(outcome.sentToken);
        reasked = true;
        attempt--;
        continue;
      }
      if (!outcome.retryable || attempt >= this.maxRetries) throw outcome.error;
      const backoff = Math.min(this.backoffBaseMs * 2 ** attempt, MAX_BACKOFF_MS);
      await sleep(Math.max(backoff, outcome.retryAfterMs ?? 0), spec.signal);
    }
  }

  /**
   * One HTTP attempt. The single place requests are made, and where the
   * session's token is added, so every call (content downloads included) uses it.
   */
  private async attempt<T>(url: URL, spec: RequestSpec<T>): Promise<AttemptOutcome<T>> {
    const sentToken = spec.anonymous ? undefined : this.session?.bearer();
    const headers: Record<string, string> = { "User-Agent": this.userAgent, Accept: spec.accept, ...spec.headers };
    if (sentToken) headers.Authorization = `Bearer ${sentToken}`;
    let res: Response;
    try {
      res = await fetch(url, { method: spec.method ?? "GET", headers, signal: spec.signal });
    } catch (err) {
      if (spec.signal?.aborted) throw spec.signal.reason;
      return { ok: false, retryable: true, error: new UpcommonsError(`Could not reach UPCommons: ${String(err)}`) };
    }
    if (res.ok) {
      try {
        return { ok: true, body: await spec.read(res) };
      } catch (err) {
        if (spec.signal?.aborted) throw spec.signal.reason;
        return { ok: false, retryable: true, error: new UpcommonsError(`Broken response from UPCommons: ${String(err)}`) };
      }
    }
    await res.body?.cancel();
    return {
      ok: false,
      retryable: res.status === 429 || res.status >= 500,
      retryAfterMs: parseRetryAfter(res.headers.get("retry-after")),
      error: new UpcommonsError(`UPCommons answered ${res.status} for ${url.pathname}`, res.status),
      sentToken,
    };
  }

  private acquireSlot(priority: RequestPriority, signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise<() => void>((resolve, reject) => {
      const queue = this.queues[priority];
      const onAbort = () => {
        const index = queue.indexOf(waiter);
        if (index !== -1) queue.splice(index, 1);
        reject(signal!.reason);
        this.pump();
      };
      const waiter: SlotWaiter = {
        priority,
        signal,
        resolve,
        cleanup: () => signal?.removeEventListener("abort", onAbort),
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      queue.push(waiter);
      this.pump();
    });
  }

  private peekNext(): SlotWaiter | undefined {
    for (const priority of PRIORITY_ORDER) {
      const queue = this.queues[priority];
      while (queue.length > 0 && queue[0]!.signal?.aborted) {
        queue.shift()!.cleanup();
      }
      if (queue.length > 0) return queue[0];
    }
    return undefined;
  }

  private pump(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    while (true) {
      const next = this.peekNext();
      if (!next) return;

      const isInteractive = next.priority === "interactive";
      const maxConcurrency = isInteractive ? this.interactiveConcurrency : 1;
      if (this.inFlight >= maxConcurrency) return;

      const anchor = isInteractive ? this.lastStart : Math.max(this.lastStart, this.lastFinish);
      const intervalMs = isInteractive ? this.interactiveIntervalMs : this.minIntervalMs;
      const wait = anchor + intervalMs - performance.now();
      if (wait > 0) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.pump();
        }, Math.ceil(wait));
        return;
      }

      this.queues[next.priority].shift();
      next.cleanup();
      this.inFlight++;
      this.lastStart = performance.now();
      let released = false;
      next.resolve(() => {
        if (released) return;
        released = true;
        this.inFlight--;
        this.lastFinish = performance.now();
        this.pump();
      });
    }
  }
}

function mergeSignals(a: AbortSignal | undefined, b: AbortSignal | undefined): AbortSignal | undefined {
  if (!a) return b;
  if (!b || a === b) return a;
  return AbortSignal.any([a, b]);
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.min(seconds * 1000, MAX_BACKOFF_MS);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.min(Math.max(date - Date.now(), 0), MAX_BACKOFF_MS);
}

/** Resolves after `ms`, or as soon as `signal` aborts (the caller checks it next). */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener("abort", done, { once: true });
  });
}
