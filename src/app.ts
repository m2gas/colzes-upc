import { existsSync, readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ExamReader } from "./exams/reader.js";
import { LiveLookup, type LiveLookupOptions } from "./live-lookup.js";
import { openWithSystem, type OpenFile } from "./open-file.js";
import { defaultPracticeExamDir } from "./paths.js";
import type { Session } from "./session/session.js";
import { readSeedHeader, sameScopes } from "./seed/seed-file.js";
import { Store, type TopUpAttempt } from "./store/store.js";
import { topUp } from "./top-up.js";
import { TOOLS } from "./tools/index.js";
import { PROMPTS } from "./prompts/index.js";
import type { ToolContext } from "./tools/context.js";
import type { UpcommonsClient } from "./upcommons/client.js";
import { VERSION } from "./version.js";

export interface ColzesOptions {
  /** Per-user data directory holding the store (and, later, cached PDFs). */
  dataDir: string;
  /** Seed loaded into the store on first run. Missing file = start empty. */
  seedPath: string;
  /** Must be the client's `session` too, so requests carry the token this keeps alive. */
  upcommons: UpcommonsClient;
  /** The student's UPCommons session (possibly none); renewed while the server runs. */
  session: Session;
  log?: (line: string) => void;
  /** Page size for the start-up top-up (tests use small pages to exercise paging). */
  topUpPageSize?: number;
  /** find_subjects' live lookup: timeout, cooldown, page size (tests shorten them). */
  liveLookup?: LiveLookupOptions;
  /** save_practice_exam's default folder and file opener (tests replace both). */
  practiceExams?: { defaultDir?: string; open?: OpenFile };
}

export interface Colzes {
  server: McpServer;
  /**
   * The start-up top-up, running in the background so it never delays the MCP
   * handshake. Resolves with its outcome (failures included); never rejects
   * except when Colzes is closed before it finishes.
   */
  topUp: Promise<TopUpAttempt>;
  close(): Promise<void>;
}

/**
 * Builds a ready-to-connect Colzes MCP server: opens the store, loads the seed
 * on first run and registers the tools. The stdio entry point and the test
 * harness both start Colzes through here, so tests exercise the real bootstrap.
 */
export async function createColzes(options: ColzesOptions): Promise<Colzes> {
  const log = options.log ?? (() => {});
  const store = Store.open(options.dataDir);

  if (!store.isSeeded()) {
    if (existsSync(options.seedPath)) {
      // About 2 s for every School (ticket 13); the MCP handshake waits for it once.
      log(`First start: loading the Exam index from ${options.seedPath} (a few seconds)…`);
      store.loadSeed(readFileSync(options.seedPath, "utf8"));
      log(`Loaded seed ${options.seedPath} into ${options.dataDir}`);
    } else {
      log(`No seed at ${options.seedPath}; starting with an empty index`);
    }
  } else if (existsSync(options.seedPath)) {
    // A new release whose seed covers other scopes (e.g. every School instead of
    // ETSEIB only), or whose kinds a newer title parser wrote (e.g. "Recuperació"
    // as a Resit): rebuild the metadata from it, keeping downloaded Exams.
    const seed = readSeedHeader(options.seedPath);
    const reason = !sameScopes(seed.scopeIds, store.topUpWatermark().scopeIds)
      ? "covers other UPCommons scopes than this index"
      : seed.titleParserVersion !== store.seedTitleParserVersion()
        ? "parses Exam titles differently from this index"
        : null;
    if (reason) {
      log(`The seed ${reason}; rebuilding it from ${options.seedPath} (a few seconds)…`);
      store.replaceSeed(readFileSync(options.seedPath, "utf8"));
      log(`The seed ${reason}; rebuilt the index from ${options.seedPath} (downloaded Exams kept)`);
    }
  }

  const server = new McpServer(
    { name: "colzes", title: "Colzes (unofficial UPC past Exams)", version: VERSION },
    {
      instructions:
        "Colzes finds UPC past Exams published in UPCommons. Start with find_subjects to get a Subject's code. " +
        "It remembers the student's School and Degree Plan after the first use (set_default). " +
        "Colzes is unofficial and not affiliated with UPC.",
    },
  );
  const stopping = new AbortController();
  const ctx: ToolContext = {
    store,
    upcommons: options.upcommons,
    session: options.session,
    reader: new ExamReader(store, options.upcommons, options.session),
    liveLookup: new LiveLookup(store, options.upcommons, { ...options.liveLookup, signal: stopping.signal }),
    practiceExams: {
      defaultDir: options.practiceExams?.defaultDir ?? defaultPracticeExamDir(),
      open: options.practiceExams?.open ?? openWithSystem,
    },
  };
  for (const register of TOOLS) register(server, ctx);
  for (const register of PROMPTS) register(server, ctx);

  // Renew the session before it expires, for as long as we run.
  options.session.keepAlive((token) => options.upcommons.renewSession(token));

  // Fetch Exams published since the newest one we have. Never awaited here:
  // an unreachable UPCommons must not delay or break startup.
  const topUpRun = topUp(store, options.upcommons, { pageSize: options.topUpPageSize, signal: stopping.signal });
  topUpRun.then(
    (a) => log(`Top-up ${a.state}${a.exams_added ? `: ${a.exams_added} new Exams` : ""}${a.message ? `. ${a.message}` : ""}`),
    () => {},
  );

  return {
    server,
    topUp: topUpRun,
    async close() {
      stopping.abort();
      options.session.stop();
      await server.close();
      store.close();
    },
  };
}
