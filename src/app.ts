import { existsSync, readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ExamReader } from "./exams/reader.js";
import { LiveLookup, type LiveLookupOptions } from "./live-lookup.js";
import { openWithSystem, type OpenFile } from "./open-file.js";
import { defaultPracticeExamDir } from "./paths.js";
import { PracticeExamLiveServer } from "./practice-exam-live.js";
import { PracticeExamRegistry } from "./practice-exam-session.js";
import { runInteractiveLogin, type LoginToolResult } from "./session/login.js";
import type { Session } from "./session/session.js";
import { readSeedHeader, sameScopes } from "./seed/seed-file.js";
import { Store, type TopUpAttempt } from "./store/store.js";
import { topUp } from "./top-up.js";
import { TOOLS } from "./tools/index.js";
import { PROMPTS } from "./prompts/index.js";
import type { PrefetchHooks, ToolContext } from "./tools/context.js";
import type { UpcommonsClient } from "./upcommons/client.js";
import { VERSION } from "./version.js";

/** Default startup top-up throttle in production: skip if synced within the last 6 hours. */
export const DEFAULT_TOP_UP_MIN_AGE_MS = 6 * 60 * 60_000;
/** Maximum blocked Exam IDs remembered for post-login TEXT-only prefetch. */
const MAX_PENDING_LOGIN_PREFETCH = 12;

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
  /**
   * Skip start-up top-up when `last_sync_at` is fresher than this many milliseconds.
   * Defaults to 6 hours in production and `0` under `VITEST` unless overridden.
   */
  topUpMinAgeMs?: number;
  /**
   * Enable speculative background TEXT-only prefetching (list_exams, single-match find_subjects,
   * and post-login retry of blocked Exams). Defaults to `true` in production and `false` under `VITEST`.
   */
  prefetch?: boolean;
  /** find_subjects' live lookup: timeout, cooldown, page size (tests shorten them). */
  liveLookup?: LiveLookupOptions;
  /** save_practice_exam's default folder and file opener (tests replace both). */
  practiceExams?: { defaultDir?: string; open?: OpenFile };
  /** Interactive browser login runner for the `login` tool (tests may inject a fake). */
  login?: () => Promise<LoginToolResult>;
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
  const isVitest = Boolean(process.env.VITEST);
  const topUpMinAgeMs = options.topUpMinAgeMs ?? (isVitest ? 0 : DEFAULT_TOP_UP_MIN_AGE_MS);
  const prefetchEnabled = options.prefetch ?? !isVitest;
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
        "Colzes finds UPC past Exams published in UPCommons (unofficial, not affiliated with UPC). " +
        "For a Practice Exam request, follow the fast 2-step flow: " +
        "(1) Call prepare_practice_exam with the Subject name, shorthand, or code — it resolves the Subject, checks login, and reads & cleans the top Exams concurrently in one call. " +
        "If it returns needs_login, call the login tool (or ask the student to run `npx @m2gas/colzes login`), then retry prepare_practice_exam; if needs_disambiguation, ask the student which Subject they want. " +
        "(2) Compose the Practice Exam and call save_practice_exam using concise Markdown (`body` with `$...$`/`$$...$$` math) and top-level `source_exam_ids` + 1-based `source_indices`; omit `solution` here so the page opens fast, then immediately follow up in the same turn with add_practice_exam_solutions(exam_handle, ...) (unless the student asked for no solutions) so worked solutions stream live into the open page without returning to chat. " +
        "For ad-hoc browsing use find_subjects, list_exams, search_exams, and get_exam. " +
        "Remember the student's School and Degree Plan with set_default once known.",
    },
  );
  const stopping = new AbortController();
  const reader = new ExamReader(store, options.upcommons, options.session);

  // Speculative background TEXT-only prefetch + post-login prefetch of blocked Exams.
  let pendingLoginPrefetch: string[] = [];
  const prefetch: PrefetchHooks | undefined = prefetchEnabled
    ? {
        texts(examIds) {
          reader.prefetchTexts(examIds, stopping.signal);
        },
        queueOnLogin(examIds) {
          if (examIds.length === 0) return;
          pendingLoginPrefetch = [...new Set([...examIds, ...pendingLoginPrefetch])].slice(0, MAX_PENDING_LOGIN_PREFETCH);
        },
      }
    : undefined;

  const unsubscribeLogin = options.session.onLogin(() => {
    if (!prefetchEnabled || stopping.signal.aborted || pendingLoginPrefetch.length === 0) return;
    const ids = pendingLoginPrefetch.splice(0);
    reader.prefetchTexts(ids, stopping.signal);
  });

  const liveSolutions = new PracticeExamLiveServer();
  const ctx: ToolContext = {
    store,
    upcommons: options.upcommons,
    session: options.session,
    reader,
    liveLookup: new LiveLookup(store, options.upcommons, { ...options.liveLookup, signal: stopping.signal }),
    practiceExams: {
      defaultDir: options.practiceExams?.defaultDir ?? defaultPracticeExamDir(),
      open: options.practiceExams?.open ?? openWithSystem,
      registry: new PracticeExamRegistry(),
      live: liveSolutions,
    },
    login: options.login ?? (() => runInteractiveLogin(options.dataDir, { upcommons: options.upcommons, log })),
    prefetch,
  };
  for (const register of TOOLS) register(server, ctx);
  for (const register of PROMPTS) register(server, ctx);

  // Renew the session before it expires, for as long as we run.
  options.session.keepAlive((token) => options.upcommons.renewSession(token));

  // Fetch Exams published since the newest one we have. Never awaited here:
  // an unreachable UPCommons must not delay or break startup.
  const topUpRun = topUp(store, options.upcommons, {
    pageSize: options.topUpPageSize,
    minAgeMs: topUpMinAgeMs,
    signal: stopping.signal,
  });
  topUpRun.then(
    (a) => log(`Top-up ${a.state}${a.exams_added ? `: ${a.exams_added} new Exams` : ""}${a.message ? `. ${a.message}` : ""}`),
    () => {},
  );

  return {
    server,
    topUp: topUpRun,
    async close() {
      stopping.abort();
      unsubscribeLogin();
      options.session.stop();
      await liveSolutions.close();
      await server.close();
      store.close();
    },
  };
}
