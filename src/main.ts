import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createColzes } from "./app.js";
import { DEFAULT_SCOPE_PATH, DEFAULT_SEED_PATH, loadHarvestScope } from "./config.js";
import { defaultDataDir } from "./paths.js";
import { buildSeed } from "./seed/build.js";
import { reparseSeedFile } from "./seed/reparse.js";
import { login, loginPageFor, logout } from "./session/login.js";
import { localLoginBrowser } from "./session/browser/index.js";
import { Session } from "./session/session.js";
import { Store, type KindReport } from "./store/store.js";
import { createHttpUpcommonsClient, DEFAULT_UPCOMMONS_API } from "./upcommons/client.js";
import { VERSION } from "./version.js";

const log = (line: string) => process.stderr.write(`[colzes] ${line}\n`);

const USAGE = `Usage:
  colzes                 Start the MCP server over stdio (what MCP clients run).
  colzes login           Sign in to UPCommons in a browser window (UPC SSO, two-factor);
                         stores only the UPCommons session token, never your password.
  colzes logout          End the UPCommons session and delete the stored token.
  colzes --version       Print the Colzes version and exit.
  colzes build-seed [--config <scope.json>] [--out <seed.sql>]
                         Maintainer: harvest Exam metadata from UPCommons into a SQL seed.
  colzes reparse-seed [--seed <seed.sql>] [--out <seed.sql>]
                         Maintainer: recompute every Exam's kind in a seed from its titles, with
                         this version's title parser. Offline; rewrites the seed in place by default.
  colzes kind-report [--headers] [--json]
                         Maintainer: how the Exams downloaded on this machine got their kind
                         (title, downloaded text, or none). Reads only the local data folder;
                         --headers also prints each Exam's header as Colzes read it.

Environment:
  COLZES_DATA_DIR        Per-user data folder (default: your OS's standard one).
  COLZES_SEED_PATH       Seed to load on first run (default: the one shipped in the package).
  COLZES_UPCOMMONS_URL   UPCommons REST API root (default: ${DEFAULT_UPCOMMONS_API}).
  COLZES_BROWSER         Browser for \`colzes login\`: \`chrome\`, \`brave\`, \`firefox\` or an executable path
                         (default: your default browser if it is one of those, else Chrome, Brave,
                         Firefox, then Edge or Chromium).`;

export async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  try {
    if (command === undefined || command === "serve") return await serve();
    if (command === "build-seed") return await buildSeedCommand(rest);
    if (command === "login") return await loginCommand();
    if (command === "logout") return await logoutCommand();
    if (command === "reparse-seed") return reparseSeedCommand(rest);
    if (command === "kind-report") return kindReportCommand(rest);
    if (command === "--version" || command === "-v" || command === "version") {
      process.stdout.write(`${VERSION}\n`);
      return;
    }
    if (command === "help" || command === "--help" || command === "-h") {
      process.stdout.write(USAGE + "\n");
      return;
    }
    log(`Unknown command "${command}".\n${USAGE}`);
    process.exitCode = 2;
  } catch (err) {
    log(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
}

function upcommonsApiUrl(): string {
  return process.env.COLZES_UPCOMMONS_URL || DEFAULT_UPCOMMONS_API;
}

function upcommons(session?: Session) {
  return createHttpUpcommonsClient({ baseUrl: upcommonsApiUrl(), session });
}

async function serve(): Promise<void> {
  const dataDir = defaultDataDir();
  const session = Session.open(dataDir, { log });
  const colzes = await createColzes({
    dataDir,
    seedPath: process.env.COLZES_SEED_PATH || DEFAULT_SEED_PATH,
    upcommons: upcommons(session),
    session,
    log,
  });
  const transport = new StdioServerTransport();
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    process.off("SIGINT", close);
    process.off("SIGTERM", close);
    void colzes.close().catch((err) => {
      log(err instanceof Error ? err.message : String(err));
    });
  };
  transport.onclose = close;
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
  await colzes.server.connect(transport);
}

async function buildSeedCommand(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: { config: { type: "string" }, out: { type: "string" } },
  });
  const scope = await loadHarvestScope(values.config ? resolve(values.config) : DEFAULT_SCOPE_PATH);
  const out = values.out ? resolve(values.out) : DEFAULT_SEED_PATH;
  const { sql, summary } = await buildSeed(upcommons(), scope, { log });
  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, sql);
  log(`Wrote ${out}: ${JSON.stringify(summary)}`);
}

/** Offline: re-parses the titles already in a seed. No UPCommons requests. */
function reparseSeedCommand(args: string[]): void {
  const { values } = parseArgs({ args, options: { seed: { type: "string" }, out: { type: "string" } } });
  const seed = values.seed ? resolve(values.seed) : DEFAULT_SEED_PATH;
  const out = values.out ? resolve(values.out) : seed;
  const { exams, changed } = reparseSeedFile(seed, out);
  log(`Wrote ${out}: re-parsed ${exams} Exam titles, ${changed} changed.`);
}

async function loginCommand(): Promise<void> {
  const { expiresAt } = await login({
    dataDir: defaultDataDir(),
    upcommons: upcommons(),
    browser: localLoginBrowser({ log }),
    loginUrl: loginPageFor(upcommonsApiUrl()),
    log,
  });
  log(
    `Logged in to UPCommons. The session is valid until ${expiresAt.toISOString()}; ` +
      "a running Colzes server picks it up without a restart and renews it while it runs.",
  );
}

async function logoutCommand(): Promise<void> {
  const result = await logout({ dataDir: defaultDataDir(), upcommons: upcommons() });
  if (result.outcome === "not_logged_in") {
    log("Not logged in; nothing to do.");
    return;
  }
  if (result.outcome === "logged_out") {
    log("Logged out of UPCommons and deleted the stored session.");
    return;
  }
  log(
    `Deleted the stored session, but could not end it at UPCommons (${result.reason}). ` +
      "It stops working by itself within 30 minutes.",
  );
  process.exitCode = 1;
}

/** Offline: opens the local store (which also backfills text-derived kinds) and reports. No UPCommons requests. */
function kindReportCommand(args: string[]): void {
  const { values } = parseArgs({ args, options: { headers: { type: "boolean" }, json: { type: "boolean" } } });
  const store = Store.open(defaultDataDir());
  try {
    const report = store.kindReport();
    process.stdout.write(values.json ? JSON.stringify(report, null, 2) + "\n" : formatKindReport(report, Boolean(values.headers)));
  } finally {
    store.close();
  }
}

function formatKindReport(r: KindReport, headers: boolean): string {
  const pct = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(1)}%` : "-");
  const c = r.cached;
  const classified = Object.values(c.classified_from_text).reduce((a, b) => a + b, 0);
  const lines = [
    `Indexed Exams: ${r.exams_indexed}. Kind from the title: ${r.kind_sources.title}; ` +
      `from downloaded text: ${r.kind_sources.text}; unknown: ${r.kind_sources.none} (${pct(r.kind_sources.none, r.exams_indexed)}).`,
    `Title names no kind: ${r.title_unknown} (${pct(r.title_unknown, r.exams_indexed)}).`,
    "",
    `Downloaded Exams: ${c.exams}.`,
    `  Title names no kind: ${c.title_unknown}. Classified from the text: ${classified} (${pct(classified, c.title_unknown)}) ` +
      `= ${Object.entries(c.classified_from_text).map(([k, n]) => `${k} ${n}`).join(", ")}; still unknown: ${c.still_unknown}.`,
    `  Title names a kind: ${c.exams - c.title_unknown}. The text agrees: ${c.title_known.agrees}, ` +
      `disagrees: ${c.title_known.disagrees} (the title wins), says nothing: ${c.title_known.text_silent}.`,
  ];
  if (headers) {
    for (const e of r.exams) {
      const seq = e.text_sequence === null ? "" : ` ${e.text_sequence}`;
      lines.push("", `${e.title}  [title: ${e.title_kind}, text: ${e.text_kind}${seq} → ${e.kind_source}]  ${e.id}`);
      lines.push(...e.header.split("\n").map((l) => `  | ${l}`));
    }
  }
  return lines.join("\n") + "\n";
}
