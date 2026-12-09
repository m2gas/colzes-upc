import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it, onTestFinished } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildSeedFrom, useTempDir, useUpcommonsStub } from "./support/harness.js";

describe("the colzes binary", () => {
  it("prints the package.json version for --version, -v, and version", async () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    for (const flag of ["--version", "-v", "version"]) {
      const { stdout, stderr } = await promisify(execFile)(process.execPath, ["dist/cli.js", flag]);
      expect(stdout).toBe(`${pkg.version}\n`);
      expect(stderr).toBe("");
    }
  });

  it("serves MCP over stdio, loading the seed into the data directory", async () => {
    const stub = await useUpcommonsStub();
    const { seedPath } = await buildSeedFrom(stub);
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["dist/cli.js"],
      env: {
        PATH: process.env.PATH ?? "",
        COLZES_DATA_DIR: useTempDir(),
        COLZES_SEED_PATH: seedPath,
        COLZES_UPCOMMONS_URL: stub.apiUrl,
      },
      stderr: "pipe",
    });
    const client = new Client({ name: "colzes-stdio-test", version: "0.0.0" });
    await client.connect(transport);
    onTestFinished(() => client.close());

    expect(client.getServerVersion()?.name).toBe("colzes");
    const result = await client.callTool({ name: "find_subjects", arguments: { query: "240016" } });
    expect(result.structuredContent).toMatchObject({ subjects: [{ code: "240016", name: "FÍSICA I" }] });
  });
});
