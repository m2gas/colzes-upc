import { existsSync, readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Store } from "./store/store.js";
import { TOOLS } from "./tools/index.js";
import type { ToolContext } from "./tools/context.js";
import type { UpcommonsClient } from "./upcommons/client.js";
import { VERSION } from "./version.js";

export interface ColzesOptions {
  /** Per-user data directory holding the store (and, later, cached PDFs). */
  dataDir: string;
  /** Seed loaded into the store on first run. Missing file = start empty. */
  seedPath: string;
  upcommons: UpcommonsClient;
  log?: (line: string) => void;
}

export interface Colzes {
  server: McpServer;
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
      store.loadSeed(readFileSync(options.seedPath, "utf8"));
      log(`Loaded seed ${options.seedPath} into ${options.dataDir}`);
    } else {
      log(`No seed at ${options.seedPath}; starting with an empty index`);
    }
  }

  const server = new McpServer(
    { name: "colzes", title: "Colzes (unofficial UPC past Exams)", version: VERSION },
    {
      instructions:
        "Colzes finds UPC past Exams published in UPCommons. Start with find_subjects to get a Subject's code. " +
        "Colzes is unofficial and not affiliated with UPC.",
    },
  );
  const ctx: ToolContext = { store, upcommons: options.upcommons };
  for (const register of TOOLS) register(server, ctx);

  return {
    server,
    async close() {
      await server.close();
      store.close();
    },
  };
}
