import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { onTestFinished } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createColzes } from "../../src/app.js";
import type { HarvestScope } from "../../src/config.js";
import { buildSeed, type BuildSeedResult } from "../../src/seed/build.js";
import { Session } from "../../src/session/session.js";
import { writeSessionToken } from "../../src/session/token-file.js";
import { SCHEMA_VERSION } from "../../src/store/schema.js";
import { STORE_FILE } from "../../src/store/store.js";
import { createHttpUpcommonsClient, type HttpUpcommonsClientOptions } from "../../src/upcommons/client.js";
import { SCOPES } from "../fixtures/upcommons/index.js";
import { startUpcommonsStub, type UpcommonsStub, type UpcommonsStubOptions } from "./upcommons-stub.js";

/**
 * Test harness. Every helper registers its own cleanup with `onTestFinished`,
 * so call them inside a test and never clean up by hand.
 *
 *   const stub = await useUpcommonsStub();
 *   const { seedPath } = await buildSeedFrom(stub);
 *   const colzes = await startColzes({ stub, seedPath });
 *   const { subjects } = await colzes.callTool("find_subjects", { query: "física" });
 */

/** Test-speed client settings: no throttle gap, quick backoff. Pass `{}` for production defaults. */
export const FAST_CLIENT: HttpUpcommonsClientOptions = { minIntervalMs: 0, backoffBaseMs: 10 };

/** The shipped config's shape, pointed at the ETSEIB fixtures. */
export const ETSEIB_SCOPE: HarvestScope = { label: "ETSEIB", scopes: [{ id: SCOPES.ETSEIB }] };

export async function useUpcommonsStub(options?: UpcommonsStubOptions): Promise<UpcommonsStub> {
  const stub = await startUpcommonsStub(options);
  onTestFinished(() => stub.close());
  return stub;
}

export function useTempDir(prefix = "colzes-test-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Runs the maintainer's seed builder against the stub and writes the seed to a temp file. */
export async function buildSeedFrom(
  stub: UpcommonsStub,
  options: { scope?: HarvestScope; client?: HttpUpcommonsClientOptions; pageSize?: number } = {},
): Promise<BuildSeedResult & { seedPath: string }> {
  const client = createHttpUpcommonsClient({ ...FAST_CLIENT, ...options.client, baseUrl: stub.apiUrl });
  const result = await buildSeed(client, options.scope ?? ETSEIB_SCOPE, { pageSize: options.pageSize });
  const seedPath = join(useTempDir("colzes-seed-"), "seed.sql");
  writeFileSync(seedPath, result.sql);
  return { ...result, seedPath };
}

export interface ColzesTestClient {
  client: Client;
  dataDir: string;
  /** Every line the server logged (stderr in production). */
  logs: string[];
  /** Calls a tool and returns its structuredContent; throws if the tool reported an error. */
  callTool<T = any>(name: string, args?: Record<string, unknown>): Promise<T>;
  /** Calls a tool and returns the raw MCP result (for asserting on errors). */
  callToolRaw(name: string, args?: Record<string, unknown>): Promise<CallToolResult>;
  /** Disconnects and closes the store (also done automatically at test end). */
  close(): Promise<void>;
}

/** Starts the real Colzes server behind an in-memory MCP client, talking to the stub. */
export async function startColzes(options: {
  stub: UpcommonsStub;
  seedPath?: string;
  /** Reuse a data dir to simulate a later run on the same machine. */
  dataDir?: string;
  client?: HttpUpcommonsClientOptions;
  /**
   * Wait for the start-up top-up to finish before returning (default true), so
   * tests see a settled index and stub traffic. `false` to observe it running.
   */
  waitForTopUp?: boolean;
  topUpPageSize?: number;
  /**
   * A UPCommons session token (from `stub.issueToken()`) stored in the data dir
   * before start, as `colzes login` (ticket 07) leaves it. Omitted = keep whatever
   * the data dir holds (nothing, for a fresh one).
   */
  sessionToken?: string;
  /** How long before expiry the server renews the session (default: production's). */
  renewBeforeMs?: number;
}): Promise<ColzesTestClient> {
  const dataDir = options.dataDir ?? useTempDir("colzes-data-");
  const logs: string[] = [];
  const log = (line: string) => void logs.push(line);
  if (options.sessionToken) writeSessionToken(dataDir, options.sessionToken);
  const session = Session.open(dataDir, { renewBeforeMs: options.renewBeforeMs, log });
  const colzes = await createColzes({
    dataDir,
    seedPath: options.seedPath ?? join(dataDir, "no-seed.sql"),
    upcommons: createHttpUpcommonsClient({ ...FAST_CLIENT, ...options.client, baseUrl: options.stub.apiUrl, session }),
    session,
    topUpPageSize: options.topUpPageSize,
    log,
  });
  if (options.waitForTopUp ?? true) await colzes.topUp;
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "colzes-test", version: "0.0.0" });
  await colzes.server.connect(serverTransport);
  await client.connect(clientTransport);

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await client.close();
    await colzes.close();
  };
  onTestFinished(close);

  const callToolRaw = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;

  return {
    client,
    dataDir,
    logs,
    callToolRaw,
    async callTool(name, args) {
      const result = await callToolRaw(name, args);
      if (result.isError) throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
      return result.structuredContent as any;
    },
    close,
  };
}

/**
 * Marks the store in `dataDir` as written by an older Colzes (an earlier schema
 * version), so the next start rebuilds the metadata tables from the seed, as
 * after an upgrade. The only helper that touches the store's internals: call it
 * between runs, never while a Colzes on that `dataDir` is open.
 */
export function simulateOlderStore(dataDir: string): void {
  const db = new DatabaseSync(join(dataDir, STORE_FILE));
  try {
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 1}`);
  } finally {
    db.close();
  }
}
