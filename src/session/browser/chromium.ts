import type { StdioOptions } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { AUTH_INFO_KEY, type LoginWindow, type PageAuthState } from "../login.js";
import { STORAGE_EXPRESSION, isOnOrigin } from "./auth-state.js";
import { BrowserProcess, within } from "./process.js";

/**
 * Chrome, Brave, Edge or Chromium, driven over the Chrome DevTools Protocol.
 * On POSIX we use a pipe (`--remote-debugging-pipe`), so no other process on
 * the machine can connect to the login window. On Windows, Chromium does not
 * support `--remote-debugging-pipe`, so we fall back to a random localhost
 * debugging port (`--remote-debugging-port=0`) over WebSocket.
 */

export interface LaunchOptions {
  executable: string;
  profileDir: string;
  env: NodeJS.ProcessEnv;
  url: string;
  headless: boolean;
  /** Called as soon as the process exists, so the caller can stop it on Ctrl-C. */
  started(proc: BrowserProcess): void;
}

export interface CdpTransport {
  readonly closed: boolean;
  onEvent: (method: string, params: Record<string, unknown>) => void;
  send(method: string, params?: Record<string, unknown>, sessionId?: string): Promise<unknown>;
  markClosed(): void;
}

export interface ChromiumLaunchSpec {
  args: string[];
  stdio: StdioOptions;
  transport: "pipe" | "websocket";
}

const STARTUP_TIMEOUT_MS = 30_000;
const DEVTOOLS_ENDPOINT_RE = /DevTools listening on (ws:\/\/\S+)/;

/** Computes Chromium CLI args, stdio configuration, and CDP transport for the given platform. */
export function chromiumLaunchSpec(
  options: Pick<LaunchOptions, "profileDir" | "url" | "headless">,
  platform: NodeJS.Platform = process.platform,
): ChromiumLaunchSpec {
  const useWebSocket = platform === "win32";
  const args = [
    `--user-data-dir=${options.profileDir}`,
    useWebSocket ? "--remote-debugging-port=0" : "--remote-debugging-pipe",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-sync",
    "--disable-background-networking",
    "--password-store=basic",
    "--use-mock-keychain",
    ...(options.headless ? ["--headless=new"] : []),
    options.url,
  ];
  return {
    args,
    // POSIX: fd 3 = our commands to the browser, fd 4 = its replies.
    // Windows: stderr carries the `DevTools listening on ws://...` URL.
    stdio: useWebSocket ? ["ignore", "ignore", "pipe"] : ["ignore", "ignore", "pipe", "pipe", "pipe"],
    transport: useWebSocket ? "websocket" : "pipe",
  };
}

export async function openChromium(options: LaunchOptions): Promise<ChromiumWindow> {
  const { executable, profileDir, env, url, headless } = options;
  // Don't offer to save the UPC password, even in a profile we delete afterwards.
  mkdirSync(join(profileDir, "Default"), { recursive: true });
  writeFileSync(
    join(profileDir, "Default", "Preferences"),
    JSON.stringify({ credentials_enable_service: false, profile: { password_manager_enabled: false } }),
  );
  const { args, stdio: stdioConfig, transport } = chromiumLaunchSpec({ profileDir, url, headless });
  const proc = BrowserProcess.start(executable, args, env, stdioConfig);
  options.started(proc);

  let cdp: CdpTransport;
  if (transport === "websocket") {
    const endpoint = await within(
      new Promise<string>((resolve, reject) => {
        proc.onStderrLine((line) => {
          const match = DEVTOOLS_ENDPOINT_RE.exec(line);
          if (match) resolve(match[1]!);
        });
        void proc.exited.then(() => reject(new Error(`the browser exited (${proc.lastOutput() || "no output"})`)));
      }),
      STARTUP_TIMEOUT_MS,
      () => `the browser didn't start its DevTools WebSocket endpoint (${proc.lastOutput() || "no output"})`,
    );
    cdp = await CdpSocket.connect(endpoint);
  } else {
    const stdio = proc.child.stdio;
    cdp = new CdpPipe(stdio[3] as Writable, stdio[4] as Readable);
  }
  void proc.exited.then(() => cdp.markClosed());

  const window = new ChromiumWindow(cdp, proc, new URL(url).origin);
  await within(window.waitForPage(), STARTUP_TIMEOUT_MS, () => `the browser didn't open a window (${proc.lastOutput() || "no output"})`);
  if (headless) await window.unmaskHeadless();
  return window;
}

interface TargetInfo {
  targetId: string;
  type: string;
  url: string;
  title: string;
}

export class ChromiumWindow implements LoginWindow {
  /** CDP session per page target we've attached to. */
  private readonly sessions = new Map<string, string>();

  constructor(
    private readonly cdp: CdpTransport,
    private readonly proc: BrowserProcess,
    private readonly origin: string,
  ) {
    cdp.onEvent = (method, params) => {
      if (method !== "Target.detachedFromTarget") return;
      for (const [target, session] of this.sessions) if (session === params.sessionId) this.sessions.delete(target);
    };
  }

  /** Resolves once the window's first tab exists; rejects if the browser dies first. */
  async waitForPage(): Promise<void> {
    for (;;) {
      if (this.cdp.closed) throw new Error(`the browser exited (${this.proc.lastOutput() || "no output"})`);
      const pages = await this.pages().catch(() => []);
      if (pages.length > 0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** The open tabs (URL and title). Also used by the maintainer's smoke check. */
  async pages(): Promise<{ url: string; title: string; targetId: string }[]> {
    const { targetInfos } = (await this.cdp.send("Target.getTargets")) as { targetInfos: TargetInfo[] };
    return targetInfos
      .filter((t) => t.type === "page" && !t.url.startsWith("devtools://"))
      .map(({ url, title, targetId }) => ({ url, title, targetId }));
  }

  /**
   * UPCommons answers 502 to a `HeadlessChrome` user agent, so a headless run
   * (the smoke check) sends the normal one and reloads. Never used for a student.
   */
  async unmaskHeadless(): Promise<void> {
    const { userAgent } = (await this.cdp.send("Browser.getVersion")) as { userAgent: string };
    const session = await this.session((await this.pages())[0]!.targetId);
    await this.cdp.send("Network.setUserAgentOverride", { userAgent: userAgent.replace("HeadlessChrome", "Chrome") }, session);
    await this.cdp.send("Page.reload", {}, session);
  }

  async readAuthState(): Promise<PageAuthState | null> {
    if (this.cdp.closed) return null;
    try {
      const pages = await this.pages();
      // The student closing the last tab counts as closing the window.
      if (pages.length === 0) return null;
      const first = await this.session(pages[0]!.targetId);
      const { cookies: all } = (await this.cdp.send("Network.getCookies", { urls: [this.origin + "/"] }, first)) as {
        cookies: { name: string; value: string }[];
      };
      const cookies = all.filter((c) => c.name === AUTH_INFO_KEY).map(({ name, value }) => ({ name, value }));
      const storage: PageAuthState["storage"] = [];
      for (const page of pages) {
        if (!isOnOrigin(page.url, this.origin)) continue;
        const values = await this.session(page.targetId)
          .then((session) => this.cdp.send("Runtime.evaluate", { expression: STORAGE_EXPRESSION, returnByValue: true }, session))
          .then((r) => ((r as { result?: { value?: unknown } }).result?.value ?? []) as unknown[])
          .catch(() => []); // the page is navigating; look again next time
        for (const value of values) if (typeof value === "string" && value) storage.push({ name: AUTH_INFO_KEY, value });
      }
      return { cookies, storage };
    } catch {
      return this.cdp.closed ? null : { cookies: [], storage: [] };
    }
  }

  async close(): Promise<void> {
    if (!this.cdp.closed) {
      await within(this.cdp.send("Storage.clearCookies"), 3000, () => "timeout").catch(() => {});
      await within(this.cdp.send("Browser.close"), 3000, () => "timeout").catch(() => {});
    }
    this.cdp.markClosed();
    await this.proc.stop();
  }

  private async session(targetId: string): Promise<string> {
    const known = this.sessions.get(targetId);
    if (known) return known;
    const { sessionId } = (await this.cdp.send("Target.attachToTarget", { targetId, flatten: true })) as { sessionId: string };
    this.sessions.set(targetId, sessionId);
    return sessionId;
  }
}

type PendingRequest = { resolve(v: unknown): void; reject(e: Error): void };

function dispatchCdpMessage(
  text: string,
  pending: Map<number, PendingRequest>,
  onEvent: (method: string, params: Record<string, unknown>) => void,
): void {
  let message: { id?: number; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { message?: string } };
  try {
    message = JSON.parse(text);
  } catch {
    return;
  }
  if (message.id !== undefined) {
    const waiter = pending.get(message.id);
    pending.delete(message.id);
    if (message.error) waiter?.reject(new Error(message.error.message ?? "CDP error"));
    else waiter?.resolve(message.result);
  } else if (message.method) {
    onEvent(message.method, message.params ?? {});
  }
}

/** A minimal CDP client over the browser's pipe: NUL-separated JSON messages. */
export class CdpPipe implements CdpTransport {
  closed = false;
  onEvent: (method: string, params: Record<string, unknown>) => void = () => {};
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private buffered = Buffer.alloc(0);

  constructor(
    private readonly out: Writable,
    input: Readable,
  ) {
    input.on("data", (chunk: Buffer) => this.receive(chunk));
    input.on("close", () => this.markClosed());
    input.on("error", () => this.markClosed());
    out.on("error", () => this.markClosed());
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("browser connection closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.out.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + "\0");
    });
  }

  markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(new Error("browser connection closed"));
    this.pending.clear();
  }

  private receive(chunk: Buffer): void {
    this.buffered = Buffer.concat([this.buffered, chunk]);
    for (let end = this.buffered.indexOf(0); end !== -1; end = this.buffered.indexOf(0)) {
      const text = this.buffered.subarray(0, end).toString("utf8");
      this.buffered = this.buffered.subarray(end + 1);
      dispatchCdpMessage(text, this.pending, this.onEvent);
    }
  }
}

/** A minimal CDP client over Node's built-in WebSocket (used on Windows). */
export class CdpSocket implements CdpTransport {
  closed = false;
  onEvent: (method: string, params: Record<string, unknown>) => void = () => {};
  private nextId = 1;
  private readonly pending = new Map<number, PendingRequest>();

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => dispatchCdpMessage(String(event.data), this.pending, this.onEvent));
    ws.addEventListener("close", () => this.markClosed());
    ws.addEventListener("error", () => this.markClosed());
  }

  static connect(url: string): Promise<CdpSocket> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const onOpen = () => {
        ws.removeEventListener("error", onError);
        resolve(new CdpSocket(ws));
      };
      const onError = () => {
        ws.removeEventListener("open", onOpen);
        reject(new Error(`could not connect to Chromium DevTools at ${url}`));
      };
      ws.addEventListener("open", onOpen, { once: true });
      ws.addEventListener("error", onError, { once: true });
    });
  }

  send(method: string, params: Record<string, unknown> = {}, sessionId?: string): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("browser connection closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject } of this.pending.values()) reject(new Error("browser connection closed"));
    this.pending.clear();
    try {
      this.ws.close();
    } catch {
      // already closed
    }
  }
}
