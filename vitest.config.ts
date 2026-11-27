import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    testTimeout: 20_000,
    globalSetup: ["test/support/global-setup.ts"],
    // node:sqlite is still flagged experimental on Node 22.
    execArgv: ["--disable-warning=ExperimentalWarning"],
  },
});
