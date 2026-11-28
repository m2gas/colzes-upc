import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { recordedContents, type StubBundle, type StubContents, type StubFile } from "../fixtures/upcommons/contents.js";
import { EXAMS_COMMUNITY, recordedExams, type StubExam } from "../fixtures/upcommons/index.js";

/**
 * An HTTP stand-in for UPCommons' REST API (the one fake in the test suite).
 * Serves recorded real metadata and records every request it receives.
 *
 * Extend it by adding a route (with its traffic category) to `ROUTES` plus
 * whatever state it needs; keep responses shaped like the real DSpace 8.2 API.
 */
export interface UpcommonsStub {
  /** API root to hand to Colzes, e.g. `http://127.0.0.1:1234/server/api`. */
  readonly apiUrl: string;
  /**
   * Every request received, in order. Prefer `requestsOf(category)` in
   * assertions: the server's start-up top-up adds `discover` traffic to every
   * run, so totals mean little (see test/README.md).
   */
  readonly requests: RecordedRequest[];
  /** The requests of the given categories, in order (a fresh array each call). */
  requestsOf(...categories: TrafficCategory[]): RecordedRequest[];
  /** Adds Exams to what the stub serves (e.g. "published after the seed was built"). */
  addExams(exams: StubExam[]): void;
  /** The next `count` requests fail with `status` (and optional Retry-After seconds). */
  failNext(count: number, status: number, retryAfterSeconds?: number): void;
  /** The next `count` requests are answered only after `ms` (a slow UPCommons). */
  delayNext(count: number, ms: number): void;
  /**
   * A UPCommons session token (a DSpace JWT) as a browser login would produce,
   * valid for `lifetimeMs` (default 30 minutes, like UPCommons). Negative = already expired.
   */
  issueToken(lifetimeMs?: number): string;
  /** UPCommons forgets every session (as after a logout elsewhere): their tokens stop working. */
  revokeSessions(): void;
  close(): Promise<void>;
}

/**
 * What a request to UPCommons is for, decided by the route it hits (see `ROUTES`):
 *
 * - `discover`: Exam metadata searches (`discover/search/objects`), made by the
 *   seed builder, the server's start-up top-up and `find_subjects`' live lookup.
 * - `content`: an Exam's bundles, file listings and file downloads (`core/...`).
 * - `auth`: session renewal, status and logout, and CSRF (`authn/...`, `security/...`).
 * - `unknown`: anything the stub has no route for (answered 404).
 */
export type TrafficCategory = "discover" | "content" | "auth" | "unknown";

export interface RecordedRequest {
  method: string;
  /** Path below the API root, e.g. `discover/search/objects`. */
  path: string;
  category: TrafficCategory;
  query: URLSearchParams;
  headers: IncomingMessage["headers"];
  /** `performance.now()` when the request arrived. */
  at: number;
  /** Status the stub answered with. */
  status: number;
}

export interface UpcommonsStubOptions {
  /** Exams to serve; defaults to every recorded fixture. */
  exams?: StubExam[];
  /** Bundles and files per Exam id; defaults to `fixtures/upcommons/contents.ts`. */
  contents?: StubContents;
}

const API_PREFIX = "/server/api/";
/** UPCommons session tokens last 30 minutes, fresh ones included (verified in the design spike). */
export const TOKEN_LIFETIME_MS = 30 * 60_000;
const CSRF_COOKIE = "DSPACE-XSRF-COOKIE";

export async function startUpcommonsStub(options: UpcommonsStubOptions = {}): Promise<UpcommonsStub> {
  const exams: StubExam[] = [...(options.exams ?? recordedExams())];
  const contents: StubContents = options.contents ?? recordedContents();
  const requests: RecordedRequest[] = [];
  const failures: { status: number; retryAfterSeconds?: number }[] = [];
  const delays: number[] = [];
  const auth = new StubAuth();

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    const path = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) : url.pathname;
    const match = matchRoute(path);
    const record: RecordedRequest = {
      method: req.method ?? "GET",
      path,
      category: match?.route.category ?? "unknown",
      query: url.searchParams,
      headers: req.headers,
      at: performance.now(),
      status: 0,
    };
    requests.push(record);
    const send: Send = (status, body, headers = {}) => {
      record.status = status;
      if (Buffer.isBuffer(body)) {
        res.writeHead(status, { "Content-Type": "application/octet-stream", ...headers });
        return void res.end(body);
      }
      res.writeHead(status, { "Content-Type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };

    const respond = () => {
      const failure = failures.shift();
      if (failure) {
        const headers: Record<string, string> = failure.retryAfterSeconds !== undefined ? { "Retry-After": String(failure.retryAfterSeconds) } : {};
        return send(failure.status, dspaceError(failure.status, url.pathname), headers);
      }
      if (!match?.route.handle) return send(404, dspaceError(404, url.pathname));
      if (record.method !== (match.route.method ?? "GET")) return send(405, dspaceError(405, url.pathname));
      match.route.handle(match.params, url, { exams, contents, auth, req }, send);
    };
    const delay = delays.shift();
    if (delay === undefined) respond();
    // The client may give up meanwhile; answer only if it's still listening.
    else setTimeout(() => void (res.destroyed ? (record.status = -1) : respond()), delay);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const apiUrl = `http://127.0.0.1:${port}/server/api`;

  return {
    apiUrl,
    requests,
    requestsOf: (...categories) => requests.filter((r) => categories.includes(r.category)),
    addExams: (more) => void exams.push(...more),
    failNext(count, status, retryAfterSeconds) {
      for (let i = 0; i < count; i++) failures.push({ status, retryAfterSeconds });
    },
    delayNext(count, ms) {
      for (let i = 0; i < count; i++) delays.push(ms);
    },
    issueToken: (lifetimeMs) => auth.issue(lifetimeMs),
    revokeSessions: () => auth.revokeAll(),
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

/** A JSON body, or a Buffer sent as-is (file content). */
type Send = (status: number, body: unknown, headers?: Record<string, string>) => void;

interface StubData {
  exams: StubExam[];
  contents: StubContents;
  auth: StubAuth;
  req: IncomingMessage;
}

/**
 * UPCommons' sessions: DSpace JWTs sent as `Authorization: Bearer`, with an
 * `exp` claim, renewed by POSTing to `authn/login` with the current token and
 * a CSRF token (header `X-XSRF-TOKEN` plus the `DSPACE-XSRF-COOKIE` cookie).
 */
class StubAuth {
  /** Live session tokens and when they expire (ms since epoch). */
  private readonly tokens = new Map<string, number>();
  private readonly csrfTokens = new Set<string>();

  issue(lifetimeMs = TOKEN_LIFETIME_MS): string {
    const expiresAt = Date.now() + lifetimeMs;
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const token = [
      part({ alg: "HS256" }),
      part({ eid: randomUUID(), sg: [], authenticationMethod: "oidc", exp: Math.floor(expiresAt / 1000) }),
      randomBytes(16).toString("base64url"),
    ].join(".");
    this.tokens.set(token, expiresAt);
    return token;
  }

  revokeAll(): void {
    this.tokens.clear();
  }

  /** The request's bearer token stops working (`authn/logout`). */
  revoke(req: IncomingMessage): void {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (token) this.tokens.delete(token);
  }

  /** True when the request carries a live session token. */
  authenticated(req: IncomingMessage): boolean {
    const token = req.headers.authorization?.match(/^Bearer (\S+)$/)?.[1];
    const expiresAt = token ? this.tokens.get(token) : undefined;
    return expiresAt !== undefined && expiresAt > Date.now();
  }

  newCsrfToken(): string {
    const token = randomUUID();
    this.csrfTokens.add(token);
    return token;
  }

  /** The request's `X-XSRF-TOKEN` header matches its CSRF cookie and was issued by us. */
  validCsrf(req: IncomingMessage): boolean {
    const header = req.headers["x-xsrf-token"];
    const cookie = (req.headers.cookie ?? "")
      .split(/;\s*/)
      .find((c) => c.startsWith(`${CSRF_COOKIE}=`))
      ?.slice(CSRF_COOKIE.length + 1);
    return typeof header === "string" && header === cookie && this.csrfTokens.has(header);
  }
}

/**
 * Every UPCommons path the stub knows, with its traffic category. Add new
 * endpoints here; a route without `handle` is classified but answers 404.
 */
interface Route {
  pattern: RegExp;
  category: Exclude<TrafficCategory, "unknown">;
  /** Default GET; other methods answer 405. */
  method?: "GET" | "POST";
  handle?: (params: string[], url: URL, data: StubData, send: Send) => void;
}

const ROUTES: Route[] = [
  { pattern: /^discover\/search\/objects$/, category: "discover", handle: (_, url, d, send) => discoverSearch(url, d.exams, send) },
  {
    pattern: /^core\/items\/([^/]+)\/bundles$/,
    category: "content",
    handle: ([id], url, d, send) => itemBundles(id!, url, d.exams, d.contents, send),
  },
  {
    pattern: /^core\/bundles\/([^/]+)\/bitstreams$/,
    category: "content",
    handle: ([id], url, d, send) => bundleBitstreams(id!, url, d.contents, send),
  },
  {
    pattern: /^core\/bitstreams\/([^/]+)\/content$/,
    category: "content",
    handle: ([id], url, d, send) => bitstreamContent(id!, url, d, send),
  },
  { pattern: /^security\/csrf$/, category: "auth", handle: (_, __, d, send) => csrf(d.auth, send) },
  { pattern: /^authn\/login$/, category: "auth", method: "POST", handle: (_, url, d, send) => renewLogin(url, d, send) },
  { pattern: /^authn\/status$/, category: "auth", handle: (_, __, d, send) => authnStatus(d, send) },
  { pattern: /^authn\/logout$/, category: "auth", method: "POST", handle: (_, url, d, send) => logout(url, d, send) },
  { pattern: /^(authn|security)\//, category: "auth" },
];

function matchRoute(path: string): { route: Route; params: string[] } | undefined {
  for (const route of ROUTES) {
    const m = path.match(route.pattern);
    if (m) return { route, params: m.slice(1) };
  }
  return undefined;
}

/** `GET /core/items/{uuid}/bundles`. An item with no recorded content has no bundles. */
function itemBundles(itemId: string, url: URL, exams: StubExam[], contents: StubContents, send: Send): void {
  if (!exams.some((e) => e.item.uuid === itemId)) return send(404, dspaceError(404, url.pathname));
  const bundles = contents[itemId] ?? [];
  const embed = url.searchParams.getAll("embed").includes("bitstreams");
  const json = bundles.map((b) => ({
    ...bundleJson(b),
    ...(embed ? { _embedded: { bitstreams: embeddedPage("bitstreams", b.files.map((f, i) => bitstreamJson(f, b, i))) } } : {}),
  }));
  send(200, embeddedPage("bundles", json));
}

/** `GET /core/bundles/{uuid}/bitstreams` */
function bundleBitstreams(bundleId: string, url: URL, contents: StubContents, send: Send): void {
  const bundle = Object.values(contents).flat().find((b) => b.uuid === bundleId);
  if (!bundle) return send(404, dspaceError(404, url.pathname));
  send(200, embeddedPage("bitstreams", bundle.files.map((f, i) => bitstreamJson(f, bundle, i))));
}

/** `GET /core/bitstreams/{uuid}/content`: the file itself; restricted content answers 401 without a live session. */
function bitstreamContent(fileId: string, url: URL, { contents, auth, req }: StubData, send: Send): void {
  const file = Object.values(contents).flat().flatMap((b) => b.files).find((f) => f.uuid === fileId);
  if (!file) return send(404, dspaceError(404, url.pathname));
  if (file.restricted && !auth.authenticated(req)) {
    return send(401, dspaceError(401, url.pathname, "Authentication is required"));
  }
  send(200, file.body, {
    "Content-Type": file.contentType,
    "Content-Disposition": `inline;filename="${file.name}"`,
  });
}

/** `GET /security/csrf`: 204 with a fresh CSRF token in a header and a cookie, like DSpace 8. */
function csrf(auth: StubAuth, send: Send): void {
  const token = auth.newCsrfToken();
  send(204, Buffer.alloc(0), {
    "DSPACE-XSRF-TOKEN": token,
    "Set-Cookie": `${CSRF_COOKIE}=${token}; Path=/server; SameSite=None; Secure; HttpOnly`,
  });
}

/**
 * `POST /authn/login` with the current bearer token and CSRF: renews the
 * session, answering with a fresh token in the `Authorization` header.
 * Password login is not served (UPC accounts can't use it anyway).
 */
function renewLogin(url: URL, { auth, req }: StubData, send: Send): void {
  if (!auth.validCsrf(req)) return send(403, dspaceError(403, url.pathname, "Invalid CSRF token"));
  if (!auth.authenticated(req)) return send(401, dspaceError(401, url.pathname, "Authentication is required"));
  send(200, Buffer.alloc(0), { Authorization: `Bearer ${auth.issue()}`, "DSPACE-XSRF-TOKEN": auth.newCsrfToken() });
}

/** `GET /authn/status`: whether the request's bearer token is a live session (200 either way, like DSpace). */
function authnStatus({ auth, req }: StubData, send: Send): void {
  send(200, { okay: true, authenticated: auth.authenticated(req), type: "status" });
}

/** `POST /authn/logout` with the bearer token and CSRF: the token stops working. 204, like DSpace. */
function logout(url: URL, { auth, req }: StubData, send: Send): void {
  if (!auth.validCsrf(req)) return send(403, dspaceError(403, url.pathname, "Invalid CSRF token"));
  if (!auth.authenticated(req)) return send(401, dspaceError(401, url.pathname, "Authentication is required"));
  auth.revoke(req);
  send(204, Buffer.alloc(0));
}

/** Shapes below follow the responses recorded from UPCommons (DSpace 8.2), minus `_links`. */
function bundleJson(b: StubBundle) {
  return { uuid: b.uuid, name: b.name, handle: null, metadata: { "dc.title": [dcValue(b.name)] }, type: "bundle" };
}

function bitstreamJson(f: StubFile, b: StubBundle, index: number) {
  return {
    id: f.uuid,
    uuid: f.uuid,
    name: f.name,
    handle: null,
    metadata: { "dc.title": [dcValue(f.name)] },
    bundleName: b.name,
    sizeBytes: f.body.length,
    checkSum: { checkSumAlgorithm: "MD5", value: createHash("md5").update(f.body).digest("hex") },
    sequenceId: index + 1,
    type: "bitstream",
  };
}

function dcValue(value: string) {
  return { value, language: null, authority: null, confidence: -1, place: 0 };
}

function embeddedPage(key: string, list: unknown[]) {
  return {
    _embedded: { [key]: list },
    page: { number: 0, size: 20, totalPages: list.length ? 1 : 0, totalElements: list.length },
  };
}

/**
 * `GET /discover/search/objects?scope=<uuid>&f.type=Examen,equals&page=N&size=M[&sort=field,DIR][&query=…]`
 *
 * `scope` is a community or collection; the Exams community (`EXAMS_COMMUNITY`)
 * is UPCommons' root for Exams, so it holds every Exam the stub serves.
 * `query` understands only what Colzes sends (see `courseQuery`), else 400.
 */
function discoverSearch(url: URL, exams: StubExam[], send: Send): void {
  const q = url.searchParams;
  if (q.get("f.type") !== "Examen,equals") {
    // Colzes must always filter to Exams; anything else is a bug in the client.
    return send(400, dspaceError(400, url.pathname, "stub only serves f.type=Examen,equals searches"));
  }
  const scope = q.get("scope");
  const size = Math.min(Number(q.get("size") ?? 20), 100);
  const page = Number(q.get("page") ?? 0);
  if (!scope || !Number.isInteger(size) || size < 1 || !Number.isInteger(page) || page < 0) {
    return send(400, dspaceError(400, url.pathname));
  }

  let matching = exams.filter((e) => scope === EXAMS_COMMUNITY || e.scopes.includes(scope)).map((e) => e.item);
  const query = q.get("query");
  if (query !== null) {
    const phrases = courseQuery(query);
    if (!phrases) return send(400, dspaceError(400, url.pathname, `stub doesn't understand query ${query}`));
    matching = matching.filter((item) => {
      const course = solrTokens((item.metadata["dc.audience.course"] ?? []).map((v) => v.value).join(" "));
      return phrases.some((p) => containsRun(course, p));
    });
  }
  const sort = q.get("sort");
  if (sort) {
    const [field = "", dir = "ASC"] = sort.split(",");
    const key = (i: StubExam["item"]) =>
      field === "lastModified" ? (i.lastModified ?? "") : (i.metadata[field]?.[0]?.value ?? "");
    matching = [...matching].sort((a, b) => key(a).localeCompare(key(b)) * (dir.toUpperCase() === "DESC" ? -1 : 1));
  }

  const totalElements = matching.length;
  const slice = matching.slice(page * size, page * size + size);
  send(200, {
    type: "discover",
    _embedded: {
      searchResult: {
        page: { number: page, size, totalPages: Math.ceil(totalElements / size), totalElements },
        _embedded: {
          objects: slice.map((item) => ({ type: "discover", _embedded: { indexableObject: item } })),
        },
      },
    },
  });
}

/**
 * The query forms Colzes sends: `dc.audience.course:"<phrase>"`, several joined
 * with ` OR `. Returns each phrase's tokens, or null for anything else. Like
 * UPCommons' Solr (checked live, ticket 14), a phrase matches a run of whole
 * words in the course field, ignoring case and accents, and `·` / `.` inside a
 * word ("INTEL·LIGÈNCIA", "INTEL.LIGÈNCIA") don't split it differently from the query.
 */
function courseQuery(query: string): string[][] | null {
  const parts = query.split(" OR ");
  const phrases: string[][] = [];
  for (const part of parts) {
    const m = part.match(/^dc\.audience\.course:"([^"\\]*)"$/);
    if (!m) return null;
    phrases.push(solrTokens(m[1]!));
  }
  return phrases;
}

function solrTokens(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/(\p{L})[·.](\p{L})/gu, "$1$2")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

function containsRun(words: string[], run: string[]): boolean {
  if (run.length === 0) return false;
  for (let i = 0; i + run.length <= words.length; i++) if (run.every((w, k) => words[i + k] === w)) return true;
  return false;
}

function dspaceError(status: number, path: string, message = "An exception has occurred") {
  return { timestamp: new Date().toISOString(), status, error: "stub error", message, path };
}
