import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUTH_INFO_KEY, type LoginWindow, type PageAuthState } from "../login.js";
import { STORAGE_EXPRESSION, cookieMatchesOrigin, isOnOrigin } from "./auth-state.js";
import type { LaunchOptions } from "./chromium.js";
import { BrowserProcess, within } from "./process.js";

/**
 * The student's own (stock) Firefox, driven over WebDriver BiDi, which Firefox
 * has built in. Firefox only offers BiDi on a localhost WebSocket; we ask for a
 * random port (`0`) and open the one WebDriver session Firefox allows straight
 * away, so no other local process can take control of the window after that.
 */

const STARTUP_TIMEOUT_MS = 60_000; // a snap's first start can be slow

/** First-run screens off, and no offer to save the UPC password, even in a profile we delete afterwards. */
const PREFS: Record<string, string | number | boolean> = {
  "browser.shell.checkDefaultBrowser": false,
  "browser.startup.homepage_override.mstone": "ignore",
  "browser.aboutwelcome.enabled": false,
  "datareporting.policy.dataSubmissionEnabled": false,
  "datareporting.policy.dataSubmissionPolicyBypassNotification": true,
  "toolkit.telemetry.reportingpolicy.firstRun": false,
  "browser.tabs.warnOnClose": false,
  "browser.warnOnQuit": false,
  "signon.rememberSignons": false,
};

export async function openFirefox(options: LaunchOptions): Promise<FirefoxWindow> {
  const { executable, profileDir, env, url, headless } = options;
  writeFileSync(
    join(profileDir, "user.js"),
    Object.entries(PREFS)
      .map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`)
      .join("\n") + "\n",
  );
  const args = [
    "--profile",
    profileDir,
    "--no-remote",
    "--new-instance",
    "--remote-debugging-port",
    "0",
    ...(headless ? ["--headless"] : []),
    url,
  ];
  const proc = BrowserProcess.start(executable, args, env, ["ignore", "ignore", "pipe"]);
  options.started(proc);

  const endpoint = await within(
    new Promise<string>((resolve, reject) => {
      proc.onStderrLine((line) => {
        const match = /WebDriver BiDi listening on (ws:\/\/\S+)/.exec(line);
        if (match) resolve(match[1]!);
      });
      void proc.exited.then(() => reject(new Error(`the browser exited (${proc.lastOutput() || "no output"})`)));
    }),
    STARTUP_TIMEOUT_MS,
    () => `Firefox didn't start its WebDriver BiDi endpoint (${proc.lastOutput() || "no output"})`,
  );
  const bidi = await BidiSocket.connect(`${endpoint.replace(/\/$/, "")}/session`);
  void proc.exited.then(() => bidi.markClosed());
  // "ignore": leave dialogs on UPC's pages to the student.
  await bidi.send("session.new", { capabilities: { alwaysMatch: { unhandledPromptBehavior: { default: "ignore" } } } });

  const window = new FirefoxWindow(bidi, proc, new URL(url).origin);
  await within(window.waitForPage(), STARTUP_TIMEOUT_MS, () => "Firefox didn't open a window");
  return window;
}

interface BidiValue {
  type: string;
  value?: unknown;
}

export class FirefoxWindow implements LoginWindow {
  constructor(
    private readonly bidi: BidiSocket,
    private readonly proc: BrowserProcess,
    private readonly origin: string,
  ) {}

  async waitForPage(): Promise<void> {
    for (;;) {
      if (this.bidi.closed) throw new Error(`the browser exited (${this.proc.lastOutput() || "no output"})`);
      if ((await this.pages().catch(() => [])).length > 0) return;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** The open tabs (URL and title). Also used by the maintainer's smoke check. */
  async pages(): Promise<{ url: string; title: string; context: string }[]> {
    const { contexts } = (await this.bidi.send("browsingContext.getTree", { maxDepth: 0 })) as {
      contexts: { context: string; url: string }[];
    };
    const pages = [];
    for (const { context, url } of contexts) {
      const title = isOnOrigin(url, this.origin) ? await this.evaluate(context, "document.title").catch(() => undefined) : undefined;
      pages.push({ context, url, title: typeof title?.value === "string" ? title.value : "" });
    }
    return pages;
  }

  async readAuthState(): Promise<PageAuthState | null> {
    if (this.bidi.closed) return null;
    try {
      const { contexts } = (await this.bidi.send("browsingContext.getTree", { maxDepth: 0 })) as {
        contexts: { context: string; url: string }[];
      };
      // The student closing the last tab counts as closing the window.
      if (contexts.length === 0) return null;
      // Filtered by name in Firefox, so no other cookie (the SSO ones included) ever reaches us.
      const { cookies: found } = (await this.bidi.send("storage.getCookies", { filter: { name: AUTH_INFO_KEY } })) as {
        cookies: { name: string; domain: string; value: BidiValue }[];
      };
      const cookies = found
        .filter((c) => c.name === AUTH_INFO_KEY && cookieMatchesOrigin(c.domain, this.origin))
        .map((c) => ({ name: c.name, value: bytesValue(c.value) }));
      const storage: PageAuthState["storage"] = [];
      for (const { context, url } of contexts) {
        if (!isOnOrigin(url, this.origin)) continue;
        const result = await this.evaluate(context, STORAGE_EXPRESSION).catch(() => undefined); // navigating; look again next time
        const items = result?.type === "array" && Array.isArray(result.value) ? (result.value as BidiValue[]) : [];
        for (const item of items) {
          if (item.type === "string" && typeof item.value === "string" && item.value) storage.push({ name: AUTH_INFO_KEY, value: item.value });
        }
      }
      return { cookies, storage };
    } catch {
      return this.bidi.closed ? null : { cookies: [], storage: [] };
    }
  }

  async close(): Promise<void> {
    if (!this.bidi.closed) {
      await within(this.bidi.send("storage.deleteCookies", {}), 3000, () => "timeout").catch(() => {});
      await within(this.bidi.send("browser.close", {}), 3000, () => "timeout").catch(() => {});
    }
    this.bidi.markClosed();
    await this.proc.stop();
  }

  private async evaluate(context: string, expression: string): Promise<BidiValue> {
    const r = (await this.bidi.send("script.evaluate", { expression, target: { context }, awaitPromise: false })) as {
      type: string;
      result?: BidiValue;
    };
    if (r.type !== "success" || !r.result) throw new Error("script error");
    return r.result;
  }
}

function bytesValue(v: BidiValue): string {
  const raw = typeof v.value === "string" ? v.value : "";
  return v.type === "base64" ? Buffer.from(raw, "base64").toString("utf8") : raw;
}

/** A minimal WebDriver BiDi client over Node's built-in WebSocket. */
class BidiSocket {
  closed = false;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();

  private constructor(private readonly ws: WebSocket) {
    ws.addEventListener("message", (event) => this.receive(String(event.data)));
    ws.addEventListener("close", () => this.markClosed());
    ws.addEventListener("error", () => this.markClosed());
  }

  static connect(url: string): Promise<BidiSocket> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener("open", () => resolve(new BidiSocket(ws)), { once: true });
      ws.addEventListener("error", () => reject(new Error(`could not connect to Firefox at ${url}`)), { once: true });
    });
  }

  send(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error("browser connection closed"));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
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

  private receive(text: string): void {
    let message: { id?: number; type?: string; result?: unknown; error?: string; message?: string };
    try {
      message = JSON.parse(text);
    } catch {
      return;
    }
    if (message.id === undefined) return; // events: we subscribe to none
    const waiter = this.pending.get(message.id);
    this.pending.delete(message.id);
    if (message.type === "error") waiter?.reject(new Error(`${message.error}: ${message.message ?? ""}`));
    else waiter?.resolve(message.result);
  }
}
