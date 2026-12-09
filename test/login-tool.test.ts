import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  DEFAULT_POLL_MS,
  login,
  loginPageFor,
  runInteractiveLogin,
  type LoginToolResult,
} from "../src/session/login.js";
import { DEFAULT_RENEW_BEFORE_MS, Session } from "../src/session/session.js";
import { deleteSessionToken, writeSessionToken } from "../src/session/token-file.js";
import { registerLogin } from "../src/tools/login.js";
import type { ToolContext } from "../src/tools/context.js";
import { createHttpUpcommonsClient } from "../src/upcommons/client.js";
import {
  FAST_CLIENT,
  fakeLoginBrowser,
  signedInState,
  useTempDir,
  useUpcommonsStub,
} from "./support/harness.js";

const MINUTE = 60_000;

/** Spins up an in-memory MCP server registering only the `login` tool against a real `Session`. */
async function startLoginTool(options: {
  dataDir?: string;
  sessionToken?: string;
  login?: () => Promise<LoginToolResult>;
} = {}) {
  const dataDir = options.dataDir ?? useTempDir("colzes-login-tool-");
  if (options.sessionToken) writeSessionToken(dataDir, options.sessionToken);
  const session = Session.open(dataDir);
  const server = new McpServer({ name: "colzes-test", version: "0.0.0" });
  const ctx = { session, login: options.login } as unknown as ToolContext;
  registerLogin(server, ctx);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "colzes-test-client", version: "0.0.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  const close = async () => {
    session.stop();
    await client.close();
    await server.close();
  };

  return {
    dataDir,
    session,
    client,
    async callLogin(args: Record<string, unknown> = {}) {
      const res = (await client.callTool({ name: "login", arguments: args })) as CallToolResult;
      expect(res.isError).not.toBe(true);
      return res.structuredContent as {
        logged_in: boolean;
        already_logged_in: boolean;
        expires_at: string | null;
        message: string;
      };
    },
    close,
  };
}

describe("login MCP tool", () => {
  it("short-circuits immediately without opening a browser when already logged in", async () => {
    const stub = await useUpcommonsStub();
    const runner = vi.fn<() => Promise<LoginToolResult>>();
    const app = await startLoginTool({ sessionToken: stub.issueToken(), login: runner });
    try {
      const result = await app.callLogin();
      expect(result.logged_in).toBe(true);
      expect(result.already_logged_in).toBe(true);
      expect(result.expires_at).not.toBeNull();
      expect(result.message).toMatch(/already logged in/i);
      expect(runner).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it("invokes the injectable runner when logged out, refreshes session, and fires onLogin", async () => {
    const stub = await useUpcommonsStub();
    const token = stub.issueToken();
    const dataDir = useTempDir("colzes-login-tool-");
    const upcommons = createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl });
    const browser = fakeLoginBrowser([signedInState(token)]);

    const app = await startLoginTool({
      dataDir,
      login: () =>
        runInteractiveLogin(dataDir, {
          upcommons,
          browser,
          apiUrl: stub.apiUrl,
          pollMs: 5,
          timeoutMs: 2000,
        }),
    });
    try {
      const onLogin = vi.fn();
      app.session.onLogin(onLogin);

      const result = await app.callLogin();
      expect(result.logged_in).toBe(true);
      expect(result.already_logged_in).toBe(false);
      expect(result.expires_at).not.toBeNull();
      expect(JSON.stringify(result)).not.toContain(token);
      expect(app.session.status().logged_in).toBe(true);
      expect(onLogin).toHaveBeenCalledTimes(1);
      expect(browser.closed).toBe(true);
    } finally {
      await app.close();
    }
  });

  it("re-runs login when force is true even if already logged in", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = useTempDir("colzes-login-tool-");
    const oldToken = stub.issueToken(10 * MINUTE);
    const freshToken = stub.issueToken(30 * MINUTE);
    const runner = vi.fn<() => Promise<LoginToolResult>>(async () => {
      writeSessionToken(dataDir, freshToken);
      return {
        logged_in: true,
        expires_at: new Date(Date.now() + 30 * MINUTE).toISOString(),
        message: "Logged in to UPCommons.",
      };
    });

    const app = await startLoginTool({ dataDir, sessionToken: oldToken, login: runner });
    try {
      const beforeExpiry = Date.parse(app.session.status().expires_at!);
      const result = await app.callLogin({ force: true });
      expect(runner).toHaveBeenCalledTimes(1);
      expect(result.logged_in).toBe(true);
      expect(result.already_logged_in).toBe(false);
      expect(Date.parse(result.expires_at!)).toBeGreaterThan(beforeExpiry);
    } finally {
      await app.close();
    }
  });

  it("returns logged_in: false with npx @m2gas/colzes login fallback when runner is unavailable or throws", async () => {
    const noRunner = await startLoginTool();
    try {
      const res = await noRunner.callLogin();
      expect(res).toMatchObject({
        logged_in: false,
        already_logged_in: false,
        expires_at: null,
        message: expect.stringMatching(/npx @m2gas\/colzes login/),
      });
    } finally {
      await noRunner.close();
    }

    const throwing = await startLoginTool({
      login: async () => {
        throw new Error("Could not find a browser for the login window.");
      },
    });
    try {
      const res = await throwing.callLogin();
      expect(res).toMatchObject({
        logged_in: false,
        already_logged_in: false,
        expires_at: null,
        message: expect.stringMatching(/Could not find a browser.*npx @m2gas\/colzes login/),
      });
    } finally {
      await throwing.close();
    }
  });

  it("deduplicates concurrent login calls so only one browser login runs and both resolve to logged_in: true", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = useTempDir("colzes-login-concurrent-");
    const token = stub.issueToken(30 * MINUTE);
    const expiresAt = new Date(Date.now() + 30 * MINUTE).toISOString();

    let finishLogin!: (result: LoginToolResult) => void;
    const runner = vi.fn<() => Promise<LoginToolResult>>(
      () =>
        new Promise<LoginToolResult>((resolve) => {
          finishLogin = resolve;
        }),
    );

    const app = await startLoginTool({ dataDir, login: runner });
    try {
      const first = app.callLogin();
      const second = app.callLogin();

      await vi.waitFor(() => expect(runner).toHaveBeenCalledTimes(1));

      writeSessionToken(dataDir, token);
      finishLogin({
        logged_in: true,
        expires_at: expiresAt,
        message: "Logged in to UPCommons.",
      });

      const [res1, res2] = await Promise.all([first, second]);
      expect(runner).toHaveBeenCalledTimes(1);
      expect(res1.logged_in).toBe(true);
      expect(res2.logged_in).toBe(true);
      expect(res1.already_logged_in).toBe(false);
      expect(res2.already_logged_in).toBe(false);

      // pendingLogin was cleared in finally, so a later forced login invokes the runner again.
      const third = app.callLogin({ force: true });
      await vi.waitFor(() => expect(runner).toHaveBeenCalledTimes(2));
      finishLogin({
        logged_in: true,
        expires_at: expiresAt,
        message: "Logged in to UPCommons.",
      });
      const res3 = await third;
      expect(res3.logged_in).toBe(true);
    } finally {
      await app.close();
    }
  });
});

describe("runInteractiveLogin", () => {
  it("returns a headless fallback with npx @m2gas/colzes login on Linux without DISPLAY/WAYLAND_DISPLAY", async () => {
    const dataDir = useTempDir("colzes-headless-");
    const result = await runInteractiveLogin(dataDir, {
      platform: "linux",
      env: {},
    });
    expect(result).toMatchObject({
      logged_in: false,
      expires_at: null,
      message: expect.stringMatching(/headless.*npx @m2gas\/colzes login/i),
    });
  });

  it("lazy-imports the browser module without circular ESM errors and falls back cleanly when browser is missing", async () => {
    const dataDir = useTempDir("colzes-missing-browser-");
    const result = await runInteractiveLogin(dataDir, {
      platform: "linux",
      env: { DISPLAY: ":0", COLZES_BROWSER: "/no/such/colzes-browser-binary" },
    });
    expect(result).toMatchObject({
      logged_in: false,
      expires_at: null,
      message: expect.stringMatching(/npx @m2gas\/colzes login/),
    });
  });

  it("returns structured failure with npx @m2gas/colzes login when the browser window is closed", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = useTempDir("colzes-closed-");
    const browser = fakeLoginBrowser([{ cookies: [], storage: [] }, null]);
    const result = await runInteractiveLogin(dataDir, {
      upcommons: createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl }),
      apiUrl: stub.apiUrl,
      browser,
      pollMs: 5,
      timeoutMs: 2000,
    });
    expect(result).toMatchObject({
      logged_in: false,
      expires_at: null,
      message: expect.stringMatching(/closed before the login finished.*npx @m2gas\/colzes login/),
    });
    expect(browser.closed).toBe(true);
  });
});

describe("login polling interval and CLI wording", () => {
  it("defaults pollMs to 250 ms (not 1000 ms)", async () => {
    expect(DEFAULT_POLL_MS).toBe(250);
    const stub = await useUpcommonsStub();
    const token = stub.issueToken();
    const dataDir = useTempDir("colzes-poll-");
    const browser = fakeLoginBrowser([{ cookies: [], storage: [] }, signedInState(token)]);

    const started = performance.now();
    await login({
      dataDir,
      upcommons: createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl }),
      browser,
      loginUrl: loginPageFor(stub.apiUrl),
      timeoutMs: 5000,
    });
    const elapsed = performance.now() - started;

    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(800);
  });

  it("uses `npx @m2gas/colzes login` wording in login errors while keeping `colzes login`", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = useTempDir("colzes-wording-");
    const upcommons = createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl });

    await expect(
      login({
        dataDir,
        upcommons,
        browser: fakeLoginBrowser([null]),
        loginUrl: loginPageFor(stub.apiUrl),
        pollMs: 5,
      }),
    ).rejects.toThrow(/npx @m2gas\/colzes login/);

    await expect(
      login({
        dataDir,
        upcommons,
        browser: fakeLoginBrowser([{ cookies: [], storage: [] }]),
        loginUrl: loginPageFor(stub.apiUrl),
        pollMs: 5,
        timeoutMs: 30,
      }),
    ).rejects.toThrow(/npx @m2gas\/colzes login/);
  });
});

describe("Session runway, guidance, fs.watch and onLogin", () => {
  it("defaults renewBeforeMs to 15 minutes and renews a 10-minute token immediately", async () => {
    expect(DEFAULT_RENEW_BEFORE_MS).toBe(15 * MINUTE);
    const stub = await useUpcommonsStub();
    const dataDir = useTempDir("colzes-renew-15m-");
    const tenMinToken = stub.issueToken(10 * MINUTE);
    writeSessionToken(dataDir, tenMinToken);

    const upcommons = createHttpUpcommonsClient({ ...FAST_CLIENT, baseUrl: stub.apiUrl });
    const session = Session.open(dataDir);
    try {
      session.keepAlive((t) => upcommons.renewSession(t));
      await vi.waitFor(() => {
        expect(stub.requestsOf("auth").filter((r) => r.path === "authn/login")).toHaveLength(1);
      });
      expect(Date.parse(session.status().expires_at!)).toBeGreaterThan(Date.now() + 25 * MINUTE);
    } finally {
      session.stop();
    }
  });

  it("recommends the `login` tool and `npx @m2gas/colzes login` (keeping `colzes login` substring)", () => {
    const dataDir = useTempDir("colzes-guidance-");
    const session = Session.open(dataDir);
    try {
      const msg = session.status().message ?? "";
      expect(msg).toMatch(/`login` tool/);
      expect(msg).toMatch(/npx @m2gas\/colzes login/);
      expect(msg).toMatch(/colzes login/);
      expect(session.loginInstruction()).toMatch(/`login` tool.*npx @m2gas\/colzes login/);
    } finally {
      session.stop();
    }
  });

  it("detects external logins and logouts via fs.watch in <200 ms and fires onLogin on non-active → active", async () => {
    const stub = await useUpcommonsStub();
    const dataDir = useTempDir("colzes-watch-");
    // Long idleCheckMs ensures only fs.watch can detect the write quickly.
    const session = Session.open(dataDir, { idleCheckMs: 60_000 });
    try {
      const logins: number[] = [];
      const unsubscribe = session.onLogin(() => {
        logins.push(performance.now());
      });

      // 1) none → active via external write
      const writtenAt = performance.now();
      writeSessionToken(dataDir, stub.issueToken());
      await vi.waitFor(() => expect(logins).toHaveLength(1), { timeout: 1000, interval: 10 });
      expect(logins[0]! - writtenAt).toBeLessThan(200);

      // 2) active → active does NOT fire onLogin again
      writeSessionToken(dataDir, stub.issueToken());
      await new Promise((r) => setTimeout(r, 80));
      expect(logins).toHaveLength(1);

      // 3) active → none (external logout) followed by none → active fires onLogin again
      deleteSessionToken(dataDir);
      await vi.waitFor(() => expect(session.status().logged_in).toBe(false), { timeout: 1000, interval: 10 });
      const reloginAt = performance.now();
      writeSessionToken(dataDir, stub.issueToken());
      await vi.waitFor(() => expect(logins).toHaveLength(2), { timeout: 1000, interval: 10 });
      expect(logins[1]! - reloginAt).toBeLessThan(200);

      // 4) unsubscribe stops future notifications
      unsubscribe();
      deleteSessionToken(dataDir);
      await vi.waitFor(() => expect(session.status().logged_in).toBe(false), { timeout: 1000, interval: 10 });
      writeSessionToken(dataDir, stub.issueToken());
      await new Promise((r) => setTimeout(r, 80));
      expect(logins).toHaveLength(2);
    } finally {
      session.stop();
    }
  });

  it("cleans up watcher on stop() and ignores watch errors on missing directories", async () => {
    const stub = await useUpcommonsStub();
    const missingDir = join(useTempDir("colzes-missing-dir-"), "does-not-exist-yet");
    const session = Session.open(missingDir);
    const onLogin = vi.fn();
    session.onLogin(onLogin);
    expect(session.status().logged_in).toBe(false);

    // Creating the directory and writing a token works via refresh() even though initial watch had no dir.
    writeSessionToken(missingDir, stub.issueToken());
    session.refresh();
    expect(session.status().logged_in).toBe(true);
    expect(onLogin).toHaveBeenCalledTimes(1);

    // After stop(), external writes do not trigger onLogin.
    deleteSessionToken(missingDir);
    session.refresh();
    session.stop();
    writeSessionToken(missingDir, stub.issueToken());
    await new Promise((r) => setTimeout(r, 80));
    expect(onLogin).toHaveBeenCalledTimes(1);
  });
});
