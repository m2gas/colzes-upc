import { writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createColzes } from "./app.js";
import { DEFAULT_SCOPE_PATH, DEFAULT_SEED_PATH, loadHarvestScope } from "./config.js";
import { defaultDataDir } from "./paths.js";
import { buildSeed } from "./seed/build.js";
import { Session } from "./session/session.js";
import { createHttpUpcommonsClient, DEFAULT_UPCOMMONS_API } from "./upcommons/client.js";

const log = (line: string) => process.stderr.write(`[colzes] ${line}\n`);

const USAGE = `Usage:
  colzes                 Start the MCP server over stdio (what MCP clients run).
  colzes build-seed [--config <scope.json>] [--out <seed.sql>]
                         Maintainer: harvest Exam metadata from UPCommons into a SQL seed.

Environment:
  COLZES_DATA_DIR        Per-user data folder (default: your OS's standard one).
  COLZES_SEED_PATH       Seed to load on first run (default: the one shipped in the package).
  COLZES_UPCOMMONS_URL   UPCommons REST API root (default: ${DEFAULT_UPCOMMONS_API}).`;

export async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  try {
    if (command === undefined || command === "serve") return await serve();
    if (command === "build-seed") return await buildSeedCommand(rest);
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

function upcommons(session?: Session) {
  return createHttpUpcommonsClient({ baseUrl: process.env.COLZES_UPCOMMONS_URL || DEFAULT_UPCOMMONS_API, session });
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
  transport.onclose = () => void colzes.close();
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
