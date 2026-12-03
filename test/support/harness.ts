import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { onTestFinished } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createColzes } from "../../src/app.js";
import type { OpenFile } from "../../src/open-file.js";
import type { LiveLookupOptions } from "../../src/live-lookup.js";
import type { HarvestScope } from "../../src/config.js";
import { buildSeed, type BuildSeedResult } from "../../src/seed/build.js";
import { reparseSeedFile as reparseSeed, type ReparseResult } from "../../src/seed/reparse.js";
import { HEADER_PARSER_VERSION } from "../../src/seed/title-parser.js";
import {
  login,
  loginPageFor,
  logout,
  type LoginBrowser,
  type LoginResult,
  type LogoutResult,
  type PageAuthState,
} from "../../src/session/login.js";
import { Session } from "../../src/session/session.js";
import { writeSessionToken } from "../../src/session/token-file.js";
import { SCHEMA_VERSION, TEXT_KINDS_TABLE } from "../../src/store/schema.js";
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

/** Runs the maintainer's `colzes reparse-seed` on a seed file, in place. Offline. */
export function reparseSeedFile(seedPath: string): ReparseResult {
  return reparseSeed(seedPath, seedPath);
}

/**
 * A copy of a seed as the release before "Recuperació" was a Resit wrote it: no
 * `-- title-parser:` header, and the Exams whose titles say "recuperació" and now
 * parse as a Resit stored as `unknown`. Rewrites the seed's text, so it lives here
 * rather than in a test. Returns the copy's path.
 */
export function simulateSeedFromOlderTitleParser(seedPath: string): string {
  const lines = readFileSync(seedPath, "utf8").split("\n");
  const older = lines
    .filter((line) => !line.startsWith("-- title-parser:"))
    .map((line) =>
      /recupera/i.test(line) ? line.replace(/^(\('[^']*','[^']*','[^']*','(?:[^']|'')*',)'resit',NULL,/, "$1'unknown',NULL,") : line,
    );
  const path = join(useTempDir("colzes-seed-"), "older-seed.sql");
  writeFileSync(path, older.join("\n"));
  return path;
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
  /** Override topUpMinAgeMs (default under VITEST is 0). */
  topUpMinAgeMs?: number;
  /** Override speculative prefetching (default under VITEST is false). */
  prefetch?: boolean;
  /** Inject a fake interactive login runner for the `login` tool. */
  login?: () => Promise<import("../../src/session/login.js").LoginToolResult>;
  /** find_subjects' live lookup settings (timeout, cooldown, page size); default: production's. */
  liveLookup?: LiveLookupOptions;
  /** Stands in for the system's file opener. Default: refuses, so no test ever opens a browser. */
  openFile?: OpenFile;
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
    topUpMinAgeMs: options.topUpMinAgeMs,
    prefetch: options.prefetch,
    login: options.login,
    liveLookup: options.liveLookup,
    practiceExams: { defaultDir: useTempDir("colzes-practice-"), open: options.openFile ?? (async () => false) },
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

/**
 * Makes the store in `dataDir` look like one written before Colzes read kinds
 * from downloaded text (ticket 12): its cached Exams keep their text, but none
 * has a text-derived kind. Touches store internals like `simulateOlderStore`;
 * call it between runs, never while a Colzes on that `dataDir` is open.
 */
export function simulateStoreBeforeTextKinds(dataDir: string): void {
  const db = new DatabaseSync(join(dataDir, STORE_FILE));
  try {
    db.exec(`DROP TABLE IF EXISTS ${TEXT_KINDS_TABLE}`);
  } finally {
    db.close();
  }
}

/**
 * Makes the kinds read from cached texts in `dataDir` look like an older header
 * parser's (`unknown`, previous `parser_version`), so the next start re-reads
 * them. Touches store internals like `simulateOlderStore`; call it between runs.
 */
export function simulateTextKindsFromOlderHeaderParser(dataDir: string): void {
  const db = new DatabaseSync(join(dataDir, STORE_FILE));
  try {
    db.prepare(`UPDATE ${TEXT_KINDS_TABLE} SET kind = 'unknown', sequence = NULL, parser_version = ?`).run(HEADER_PARSER_VERSION - 1);
  } finally {
    db.close();
  }
}

/**
 * `colzes login` with a scripted browser instead of Playwright. The window
 * shows `states` one per poll (the last one repeats); `null` means the student
 * closed it. Build a signed-in state with `signedInState(token)`.
 */
export interface FakeLoginBrowser extends LoginBrowser {
  /** URLs the CLI opened, in order. */
  opened: string[];
  /** Whether the CLI closed the browser. */
  closed: boolean;
}

export function fakeLoginBrowser(states: (PageAuthState | null)[]): FakeLoginBrowser {
  const fake: FakeLoginBrowser = {
    opened: [],
    closed: false,
    async open(url) {
      fake.opened.push(url);
      let next = 0;
      return {
        async readAuthState() {
          const state = states[Math.min(next++, states.length - 1)];
          return state === undefined ? { cookies: [], storage: [] } : state;
        },
        async close() {
          fake.closed = true;
        },
      };
    },
  };
  return fake;
}

/** What the UPCommons web app holds after a sign-in: its `dsAuthInfo` cookie, URL-encoded JSON like DSpace Angular writes it. */
export function signedInState(token: string, extra: Partial<PageAuthState> = {}): PageAuthState {
  const authInfo = encodeURIComponent(JSON.stringify({ accessToken: token, expires: Date.now() + 30 * 60_000 }));
  return {
    cookies: [...(extra.cookies ?? []), { name: "dsAuthInfo", value: authInfo }],
    storage: extra.storage ?? [],
  };
}

/** Runs `colzes login` against the stub with a fake browser. Resolves to its result, or rejects like the CLI would. */
export function runLogin(options: {
  stub: UpcommonsStub;
  browser: LoginBrowser;
  dataDir?: string;
  timeoutMs?: number;
}): { dataDir: string; logs: string[]; result: Promise<LoginResult> } {
  const dataDir = options.dataDir ?? useTempDir("colzes-data-");
  const logs: string[] = [];
  const result = login({
    dataDir,
    upcommons: createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: options.stub.apiUrl }),
    browser: options.browser,
    loginUrl: loginPageFor(options.stub.apiUrl),
    pollMs: 5,
    timeoutMs: options.timeoutMs ?? 5000,
    log: (line) => void logs.push(line),
  });
  result.catch(() => {}); // the caller awaits it; don't report it as unhandled meanwhile
  return { dataDir, logs, result };
}

/** Runs `colzes logout` against the stub for the session stored in `dataDir`. */
export function runLogout(stub: UpcommonsStub, dataDir: string): Promise<LogoutResult> {
  return logout({ dataDir, upcommons: createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl }) });
}
