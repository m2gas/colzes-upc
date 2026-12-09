import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Store } from "../src/store/store.js";
import { topUp } from "../src/top-up.js";
import { createHttpUpcommonsClient } from "../src/upcommons/client.js";
import { buildSeedFrom, useUpcommonsStub } from "./support/harness.js";

interface RecordedHit {
  path: string;
  arrivedAt: number;
  finishedAt: number;
  inFlightAtArrival: number;
}

interface ControlledServer {
  baseUrl: string;
  hits: RecordedHit[];
  readonly maxInFlight: number;
  readonly inFlight: number;
  /** Install a hook run before responding to each request (e.g. delay or wait on a gate). */
  onRequest(fn: (path: string, req: IncomingMessage) => Promise<void> | void): void;
  close(): Promise<void>;
}

function deferred<T = void>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function startControlledServer(): Promise<ControlledServer> {
  const hits: RecordedHit[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let hook: ((path: string, req: IncomingMessage) => Promise<void> | void) | undefined;

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const path = url.pathname.replace(/^\/api\//, "");
    const arrivedAt = performance.now();
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    const hit: RecordedHit = { path, arrivedAt, finishedAt: arrivedAt, inFlightAtArrival: inFlight };
    hits.push(hit);

    try {
      await hook?.(path, req);
    } finally {
      inFlight--;
      hit.finishedAt = performance.now();
    }

    if (res.destroyed || req.destroyed) return;

    if (path === "discover/search/objects") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          _embedded: {
            searchResult: {
              page: { number: 0, size: 1, totalElements: 0, totalPages: 1 },
              _embedded: { objects: [] },
            },
          },
        }),
      );
      return;
    }
    if (path === "authn/status") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ authenticated: true }));
      return;
    }
    if (path.endsWith("/bundles")) {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ _embedded: { bundles: [] } }));
      return;
    }
    if (path.endsWith("/content")) {
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.end(Buffer.from("ok"));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  const close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  cleanups.push(close);

  return {
    baseUrl: `http://127.0.0.1:${port}/api`,
    hits,
    get maxInFlight() {
      return maxInFlight;
    },
    get inFlight() {
      return inFlight;
    },
    onRequest(fn) {
      hook = fn;
    },
    close,
  };
}

describe("PoliteHttp scheduling and priority lanes", () => {
  it("dispatches queued requests in strict priority order: interactive > auth > background", async () => {
    const srv = await startControlledServer();
    const holdArrived = deferred();
    const releaseHold = deferred();
    srv.onRequest(async (path) => {
      if (path.includes("hold")) {
        holdArrived.resolve();
        await releaseHold.promise;
      }
    });

    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      minIntervalMs: 0,
      interactiveConcurrency: 1,
    });

    const hold = client.listFiles("hold", { priority: "background" });
    await holdArrived.promise;

    // Queue lower priorities first, then auth, then interactive.
    const bg1 = client.listFiles("bg-1", { priority: "background" });
    const bg2 = client.listFiles("bg-2"); // defaults to background
    const auth = client.sessionStatus("token");
    const int1 = client.listFiles("int-1", { priority: "interactive" });
    const int2 = client.listFiles("int-2", { priority: "interactive" });

    releaseHold.resolve();
    await Promise.all([hold, bg1, bg2, auth, int1, int2]);

    const labels = srv.hits.map((h) => {
      if (h.path === "authn/status") return "auth";
      return h.path.match(/items\/([^/]+)\/bundles/)?.[1] ?? h.path;
    });
    expect(labels).toEqual(["hold", "int-1", "int-2", "auth", "bg-1", "bg-2"]);
  });

  it("lets interactive requests jump ahead of queued background requests even while a background request is in flight", async () => {
    const srv = await startControlledServer();
    const bg0Arrived = deferred();
    const releaseBg0 = deferred();
    srv.onRequest(async (path) => {
      if (path.includes("bg-0")) {
        bg0Arrived.resolve();
        await releaseBg0.promise;
      }
    });

    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      minIntervalMs: 0,
      // default interactiveConcurrency = 2
    });

    const bg0 = client.listFiles("bg-0", { priority: "background" });
    await bg0Arrived.promise;

    const bg1 = client.listFiles("bg-1", { priority: "background" });
    const int1 = client.listFiles("int-1", { priority: "interactive" });

    // Interactive completes even while bg-0 is still held in flight, while bg-1 stays queued.
    await int1;
    expect(srv.hits.map((h) => h.path)).toEqual(["core/items/bg-0/bundles", "core/items/int-1/bundles"]);

    releaseBg0.resolve();
    await Promise.all([bg0, bg1]);
    expect(srv.hits.map((h) => h.path)).toEqual([
      "core/items/bg-0/bundles",
      "core/items/int-1/bundles",
      "core/items/bg-1/bundles",
    ]);
  });

  it("runs interactive requests with concurrency = 2 and 250 ms lastStart spacing by default", async () => {
    const srv = await startControlledServer();
    // Hold each request long enough (350 ms) that 2 overlap at once, while 4 queued
    // requests must never exceed concurrency = 2.
    srv.onRequest(async () => {
      await delay(350);
    });

    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      // Defaults: minIntervalMs = 500, interactiveConcurrency = 2, interactiveIntervalMs = 250
    });

    await Promise.all([
      client.listFiles("i-1", { priority: "interactive" }),
      client.listFiles("i-2", { priority: "interactive" }),
      client.listFiles("i-3", { priority: "interactive" }),
      client.listFiles("i-4", { priority: "interactive" }),
    ]);

    expect(srv.hits).toHaveLength(4);
    expect(srv.maxInFlight).toBe(2);
    for (let i = 1; i < srv.hits.length; i++) {
      const gap = srv.hits[i]!.arrivedAt - srv.hits[i - 1]!.arrivedAt;
      expect(gap).toBeGreaterThanOrEqual(250 - 20);
    }
  });

  it("uses lastStart pacing on interactive requests instead of waiting post-finish", async () => {
    const srv = await startControlledServer();
    const firstHoldMs = 280;
    let count = 0;
    srv.onRequest(async () => {
      if (count++ === 0) await delay(firstHoldMs);
    });

    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      minIntervalMs: 500,
      interactiveConcurrency: 1,
      interactiveIntervalMs: 180,
    });

    await Promise.all([
      client.listFiles("slow-1", { priority: "interactive" }),
      client.listFiles("fast-2", { priority: "interactive" }),
    ]);

    expect(srv.maxInFlight).toBe(1);
    const [first, second] = srv.hits;
    // Start-to-start exceeds interactiveIntervalMs because the first request itself took 280 ms.
    expect(second!.arrivedAt - first!.arrivedAt).toBeGreaterThanOrEqual(180 - 20);
    // Under lastStart pacing, second starts right after first finishes (not first.finishedAt + 180 ms).
    // Generous margin avoids flake under parallel Vitest load while still ruling out a 180 ms post-finish wait.
    expect(second!.arrivedAt - first!.finishedAt).toBeLessThan(120);
  });

  it("caps interactiveIntervalMs by minIntervalMs when minIntervalMs is lower", async () => {
    const srv = await startControlledServer();
    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      minIntervalMs: 80,
      // interactiveIntervalMs omitted (default 250) -> capped to 80
    });

    const started = performance.now();
    await Promise.all([
      client.listFiles("cap-1", { priority: "interactive" }),
      client.listFiles("cap-2", { priority: "interactive" }),
      client.listFiles("cap-3", { priority: "interactive" }),
    ]);
    const total = performance.now() - started;

    expect(srv.hits).toHaveLength(3);
    // 3 requests at 80 ms start-to-start spacing take ~160 ms (vs ~500 ms if uncapped at 250 ms).
    // Measuring total elapsed avoids cold-TCP arrival jitter compressing a single pair's server delta.
    expect(total).toBeGreaterThanOrEqual(140);
    expect(total).toBeLessThan(450);
  });

  it("keeps background requests strictly serialized (1 in-flight) at >= minIntervalMs spacing", async () => {
    const srv = await startControlledServer();
    srv.onRequest(async () => {
      await delay(60);
    });

    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      // Default minIntervalMs = 500
    });

    await Promise.all([
      client.listFiles("bg-a"),
      client.downloadBitstream("bg-b"),
      client.searchExams({ scope: "s", page: 0, size: 1 }),
    ]);

    expect(srv.hits).toHaveLength(3);
    expect(srv.maxInFlight).toBe(1);
    for (let i = 1; i < srv.hits.length; i++) {
      expect(srv.hits[i]!.arrivedAt - srv.hits[i - 1]!.arrivedAt).toBeGreaterThanOrEqual(500 - 20);
    }
  });

  it("aborts a request waiting in the queue without ever sending it", async () => {
    const srv = await startControlledServer();
    const holdArrived = deferred();
    const releaseHold = deferred();
    srv.onRequest(async (path) => {
      if (path.includes("hold")) {
        holdArrived.resolve();
        await releaseHold.promise;
      }
    });

    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      minIntervalMs: 0,
    });

    const hold = client.listFiles("hold", { priority: "background" });
    await holdArrived.promise;

    const ac = new AbortController();
    const reason = new Error("cancelled while queued");
    const aborted = client.downloadBitstream("never-sent", { priority: "background", signal: ac.signal });
    const kept = client.listFiles("still-runs", { priority: "background" });

    ac.abort(reason);
    // Rejects immediately while `hold` is still in flight.
    await expect(aborted).rejects.toBe(reason);

    releaseHold.resolve();
    await Promise.all([hold, kept]);
    expect(srv.hits.map((h) => h.path)).toEqual(["core/items/hold/bundles", "core/items/still-runs/bundles"]);
  });

  it("aborts a request waiting on the pacing timer immediately", async () => {
    const srv = await startControlledServer();
    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      minIntervalMs: 5_000,
    });

    await client.listFiles("first", { priority: "background" });

    const ac = new AbortController();
    const reason = new Error("abort during interval wait");
    const started = performance.now();
    const second = client.listFiles("second", { priority: "background", signal: ac.signal });
    setTimeout(() => ac.abort(reason), 30);

    await expect(second).rejects.toBe(reason);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(srv.hits).toHaveLength(1);
  });
});

describe("topUp AbortSignal passthrough and minAgeMs throttling", () => {
  async function seededStore() {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const dataDir = mkdtempSync(join(tmpdir(), "colzes-polite-http-"));
    const store = Store.open(dataDir);
    store.loadSeed(readFileSync(seedPath, "utf8"));
    cleanups.push(() => {
      store.close();
      rmSync(dataDir, { recursive: true, force: true });
    });
    return { stub, store };
  }

  it("aborts an in-flight topUp request promptly when its signal fires", async () => {
    const { store } = await seededStore();
    const srv = await startControlledServer();
    const arrived = deferred();
    const never = deferred();
    srv.onRequest(async () => {
      arrived.resolve();
      await never.promise;
    });

    const client = createHttpUpcommonsClient({
      baseUrl: srv.baseUrl,
      minIntervalMs: 0,
      maxRetries: 0,
    });

    const ac = new AbortController();
    const reason = new Error("server closing");
    const run = topUp(store, client, { signal: ac.signal });
    await arrived.promise;

    const abortAt = performance.now();
    ac.abort(reason);
    await expect(run).rejects.toBe(reason);
    expect(performance.now() - abortAt).toBeLessThan(500);
    never.resolve();
  });

  it("skips UPCommons when last_sync_at is fresher than minAgeMs, and runs when stale or default", async () => {
    const { stub, store } = await seededStore();
    const client = createHttpUpcommonsClient({ baseUrl: stub.apiUrl, minIntervalMs: 0 });

    // Initial top-up succeeds and sets last_sync_at.
    const first = await topUp(store, client);
    expect(first.state).toBe("succeeded");
    const lastSyncAt = store.indexStatus().last_sync_at;
    expect(lastSyncAt).toEqual(expect.any(String));

    const requestsAfterFirst = stub.requestsOf("discover").length;

    // Within minAgeMs: skipped with 0 HTTP requests, preserving last_sync_at.
    const skipped = await topUp(store, client, { minAgeMs: 60_000 });
    expect(skipped).toMatchObject({ state: "skipped", exams_added: 0 });
    expect(stub.requestsOf("discover")).toHaveLength(requestsAfterFirst);
    expect(store.indexStatus().last_sync_at).toBe(lastSyncAt);

    // Default (minAgeMs = 0): always checks UPCommons.
    const forced = await topUp(store, client);
    expect(forced.state).toBe("succeeded");
    expect(stub.requestsOf("discover").length).toBeGreaterThan(requestsAfterFirst);

    // Once older than minAgeMs: runs again.
    const requestsAfterForced = stub.requestsOf("discover").length;
    await delay(25);
    const afterAge = await topUp(store, client, { minAgeMs: 10 });
    expect(afterAge.state).toBe("succeeded");
    expect(stub.requestsOf("discover").length).toBeGreaterThan(requestsAfterForced);
  });
});
