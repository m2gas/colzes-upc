import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** Connection details embedded in a Practice Exam HTML page while solutions are pending. */
export interface LiveSolutionsConfig {
  /** Loopback origin of the local Colzes live-solutions server (`http://127.0.0.1:<port>`). */
  origin: string;
  /** Opaque `exam_handle` matching the session registry. */
  handle: string;
  /** Per-exam random capability token required on every request. */
  token: string;
}

/** Wire payload returned by `GET /exams/:handle/solutions` and pushed over SSE `event: solutions`. */
export interface LiveSolutionsPayload {
  /** Map from 1-based question number string (e.g. `"1"`) to sanitized HTML fragment. */
  solutions: Record<string, string>;
  total: number;
  done: boolean;
}

/** Session-scoped bridge that streams newly added solutions to open Practice Exam HTML tabs. */
export interface PracticeExamLiveBridge {
  prepareExam(handle: string, totalQuestions: number): Promise<LiveSolutionsConfig>;
  publishSolutions(handle: string, solutions: Map<number, string>): void;
  close(): Promise<void>;
}

interface LiveExamState {
  token: Buffer;
  total: number;
  solutions: Map<number, string>;
  clients: Set<ServerResponse>;
}

const DEFAULT_MAX_ENTRIES = 50;
const DEFAULT_KEEPALIVE_MS = 25_000;
const ROUTE_RE = /^\/exams\/([^/]+)\/(solutions|events)$/;

function tokensEqual(expected: Buffer, provided: string | null): boolean {
  if (!provided) return false;
  const actual = Buffer.from(provided, "utf8");
  if (actual.length !== expected.length) return false;
  return timingSafeEqual(expected, actual);
}

function buildPayload(state: LiveExamState): LiveSolutionsPayload {
  const solutions: Record<string, string> = {};
  for (const [questionNumber, html] of state.solutions.entries()) {
    solutions[String(questionNumber)] = html;
  }
  return {
    solutions,
    total: state.total,
    done: state.total > 0 && state.solutions.size >= state.total,
  };
}

function sseFrame(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * Lazy loopback-only (`127.0.0.1:0`) HTTP + SSE bridge for live Practice Exam solutions.
 *
 * Security boundaries:
 * - Binds strictly to `127.0.0.1` on an ephemeral port, started only when a Practice Exam
 *   is saved without solutions.
 * - Requires both an opaque `handle` and a per-exam random 16-byte `token` compared in
 *   constant time (missing/wrong values return 404).
 * - Sets `Access-Control-Allow-Origin: null` ONLY when the request sends `Origin: null`
 *   (which browsers send from local `file://` pages), never for web `http(s)://` origins.
 * - Server and keepalive timer are `.unref()`'d so they never pin a process open.
 */
export class PracticeExamLiveServer implements PracticeExamLiveBridge {
  private server: Server | undefined;
  private startPromise: Promise<string> | undefined;
  private origin: string | undefined;
  private keepAliveTimer: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly exams = new Map<string, LiveExamState>();
  private readonly maxEntries: number;
  private readonly keepAliveMs: number;

  constructor(options: { maxEntries?: number; keepAliveMs?: number } = {}) {
    this.maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);
    this.keepAliveMs = Math.max(100, options.keepAliveMs ?? DEFAULT_KEEPALIVE_MS);
  }

  /** True once the loopback server has bound a port and has not been closed. */
  get isRunning(): boolean {
    return this.server !== undefined && this.origin !== undefined && !this.closed;
  }

  async prepareExam(handle: string, totalQuestions: number): Promise<LiveSolutionsConfig> {
    const origin = await this.ensureStarted();
    const tokenStr = randomBytes(16).toString("base64url");
    const state: LiveExamState = {
      token: Buffer.from(tokenStr, "utf8"),
      total: Math.max(0, totalQuestions),
      solutions: new Map(),
      clients: new Set(),
    };
    this.exams.set(handle, state);
    while (this.exams.size > this.maxEntries) {
      const oldestKey = this.exams.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = this.exams.get(oldestKey);
      this.exams.delete(oldestKey);
      if (evicted) this.endClients(evicted);
    }
    return { origin, handle, token: tokenStr };
  }

  publishSolutions(handle: string, solutions: Map<number, string>): void {
    const state = this.exams.get(handle);
    if (!state) return;
    state.solutions = new Map(solutions);
    // Refresh recency to mirror PracticeExamRegistry.
    this.exams.delete(handle);
    this.exams.set(handle, state);

    const payload = buildPayload(state);
    const frame = sseFrame("solutions", payload);
    for (const res of [...state.clients]) {
      try {
        res.write(frame);
        if (payload.done) {
          state.clients.delete(res);
          res.end();
        }
      } catch {
        state.clients.delete(res);
      }
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.keepAliveTimer) {
      clearInterval(this.keepAliveTimer);
      this.keepAliveTimer = undefined;
    }
    for (const state of this.exams.values()) {
      this.endClients(state);
    }
    this.exams.clear();

    const server = this.server;
    this.server = undefined;
    this.origin = undefined;
    this.startPromise = undefined;
    if (!server) return;

    server.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  private ensureStarted(): Promise<string> {
    if (this.closed) return Promise.reject(new Error("PracticeExamLiveServer is closed."));
    if (this.origin) return Promise.resolve(this.origin);
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => this.handleRequest(req, res));
      const onError = (err: Error) => {
        this.startPromise = undefined;
        reject(err);
      };
      server.once("error", onError);
      server.listen(0, "127.0.0.1", () => {
        server.off("error", onError);
        if (this.closed) {
          server.closeAllConnections?.();
          server.close(() => reject(new Error("PracticeExamLiveServer was closed during startup.")));
          return;
        }
        server.unref();
        const addr = server.address() as AddressInfo;
        this.server = server;
        this.origin = `http://127.0.0.1:${addr.port}`;
        this.keepAliveTimer = setInterval(() => this.sendKeepAlives(), this.keepAliveMs);
        this.keepAliveTimer.unref();
        resolve(this.origin);
      });
    });

    return this.startPromise;
  }

  private sendKeepAlives(): void {
    for (const state of this.exams.values()) {
      for (const res of [...state.clients]) {
        try {
          res.write(": keepalive\n\n");
        } catch {
          state.clients.delete(res);
        }
      }
    }
  }

  private endClients(state: LiveExamState): void {
    for (const res of [...state.clients]) {
      state.clients.delete(res);
      try {
        res.end();
      } catch {
        // Ignore already-closed sockets.
      }
    }
  }

  private handleRequest(req: IncomingMessage, res: ServerResponse): void {
    const originHeader = req.headers.origin;
    const allowNullOrigin = originHeader === "null";
    const headers: Record<string, string> = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      Vary: "Origin",
    };
    if (allowNullOrigin) {
      headers["Access-Control-Allow-Origin"] = "null";
    }

    if (req.method === "OPTIONS") {
      if (!allowNullOrigin) {
        res.writeHead(403, headers);
        res.end();
        return;
      }
      headers["Access-Control-Allow-Methods"] = "GET, OPTIONS";
      headers["Access-Control-Allow-Headers"] = "Content-Type";
      if (req.headers["access-control-request-private-network"] === "true") {
        headers["Access-Control-Allow-Private-Network"] = "true";
      }
      res.writeHead(204, headers);
      res.end();
      return;
    }

    if (req.method !== "GET") {
      res.writeHead(405, { ...headers, Allow: "GET, OPTIONS" });
      res.end();
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    } catch {
      res.writeHead(400, headers);
      res.end();
      return;
    }

    const match = ROUTE_RE.exec(parsed.pathname);
    if (!match) {
      res.writeHead(404, { ...headers, "Content-Type": "application/json; charset=utf-8" });
      res.end('{"error":"not_found"}');
      return;
    }

    let handle: string;
    try {
      handle = decodeURIComponent(match[1]!);
    } catch {
      res.writeHead(404, { ...headers, "Content-Type": "application/json; charset=utf-8" });
      res.end('{"error":"not_found"}');
      return;
    }

    const endpoint = match[2]!;
    const state = this.exams.get(handle);
    if (!state || !tokensEqual(state.token, parsed.searchParams.get("token"))) {
      res.writeHead(404, { ...headers, "Content-Type": "application/json; charset=utf-8" });
      res.end('{"error":"not_found"}');
      return;
    }

    const payload = buildPayload(state);
    if (endpoint === "solutions") {
      res.writeHead(200, { ...headers, "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(payload));
      return;
    }

    res.writeHead(200, {
      ...headers,
      "Content-Type": "text/event-stream; charset=utf-8",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.flushHeaders?.();
    res.write(sseFrame("solutions", payload));
    if (payload.done) {
      res.end();
      return;
    }

    state.clients.add(res);
    const cleanup = () => {
      state.clients.delete(res);
    };
    req.once("close", cleanup);
    res.once("close", cleanup);
  }
}
