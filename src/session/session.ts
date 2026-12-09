import { watch, type FSWatcher } from "node:fs";
import { UpcommonsError, type SessionAuth } from "../upcommons/client.js";
import { SESSION_FILE, readSessionToken, sessionFileMtime, writeSessionToken } from "./token-file.js";

/** What `status()` reports about the student's UPCommons session. */
export interface SessionStatus {
  logged_in: boolean;
  /** When the stored token expires (or expired); null when there is none. */
  expires_at: string | null;
  /** What the student should do, when not logged in; null when all is well. */
  message: string | null;
}

/** Exchanges a live session token for a fresh one (`UpcommonsClient.renewSession`). */
export type RenewToken = (token: string) => Promise<string>;

export interface SessionOptions {
  /** Renew this long before the token expires. Default 15 minutes (tokens last 30). */
  renewBeforeMs?: number;
  /** After a renewal fails for a passing reason (network, 5xx), try again this much later. Default 1 minute. */
  retryDelayMs?: number;
  /** With no usable token, look for a new login this often. Default 1 minute. */
  idleCheckMs?: number;
  log?: (line: string) => void;
}

/** Default renewal lead time: 15 minutes before the 30-minute UPCommons token expires. */
export const DEFAULT_RENEW_BEFORE_MS = 15 * 60_000;

const LOGIN =
  "Call the `login` tool to sign in via browser, or ask the student to run `npx @m2gas/colzes login` in a terminal, then try again.";
/** Never renew more often than this, whatever the margin (a guard against a renewal loop). */
const MIN_RENEW_GAP_MS = 1000;

type State =
  | { kind: "none" }
  | { kind: "unreadable"; token: string }
  | { kind: "active" | "expired"; token: string; expiresAt: number }
  | { kind: "rejected"; token: string; expiresAt: number | null };

/**
 * The student's UPCommons session: the token `npx @m2gas/colzes login` (or the `login`
 * MCP tool) stored in the data directory, kept alive while the server runs.
 *
 * - `bearer()` gives the HTTP client the token to send, only while it's usable.
 * - The token file is re-read whenever it changes on disk (and watched via a
 *   best-effort unref'd `fs.watch`), so an external login or logout takes effect
 *   immediately without restarting the server.
 * - `keepAlive()` renews the token `renewBeforeMs` before it expires and saves
 *   the fresh one, so the next run starts with it too.
 *
 * The token never leaves this module and the HTTP client: it is not logged and
 * not part of `status()`.
 */
export class Session implements SessionAuth {
  private state: State = { kind: "none" };
  private loadedMtime: number | undefined;
  private renew: RenewToken | undefined;
  private timer: NodeJS.Timeout | undefined;
  private watcher: FSWatcher | undefined;
  private readonly loginListeners = new Set<() => void>();
  private renewing = false;
  private stopped = false;
  /** `performance.now()` before which no renewal is attempted (gap after a renewal, wait after a failure). */
  private notBefore = 0;
  private readonly renewBeforeMs: number;
  private readonly retryDelayMs: number;
  private readonly idleCheckMs: number;
  private readonly log: (line: string) => void;

  private constructor(
    private readonly dataDir: string,
    options: SessionOptions,
  ) {
    this.renewBeforeMs = options.renewBeforeMs ?? DEFAULT_RENEW_BEFORE_MS;
    this.retryDelayMs = options.retryDelayMs ?? 60_000;
    this.idleCheckMs = options.idleCheckMs ?? 60_000;
    this.log = options.log ?? (() => {});
  }

  /** The session stored in `dataDir` (possibly none). */
  static open(dataDir: string, options: SessionOptions = {}): Session {
    const session = new Session(dataDir, options);
    session.sync(false);
    session.startWatching();
    return session;
  }

  /** The token to send with a request to UPCommons, or undefined when there's no usable session. */
  bearer(): string | undefined {
    this.sync(false);
    return this.state.kind === "active" ? this.state.token : undefined;
  }

  /** UPCommons answered 401 to a request carrying `token`: it no longer accepts it. */
  rejected(token: string): void {
    if (this.state.kind !== "active" || this.state.token !== token) return;
    this.state = { kind: "rejected", token, expiresAt: this.state.expiresAt };
    this.log("UPCommons no longer accepts the stored session; the student needs to use the `login` tool or run `npx @m2gas/colzes login` again.");
    this.schedule();
  }

  status(): SessionStatus {
    this.sync(false);
    const s = this.state;
    const expires_at = "expiresAt" in s && s.expiresAt !== null ? new Date(s.expiresAt).toISOString() : null;
    return { logged_in: s.kind === "active", expires_at, message: s.kind === "active" ? null : this.problem() };
  }

  /**
   * Why a restricted read can't be authorised right now and what to do about
   * it, written for the agent. Recommends the `login` tool or `npx @m2gas/colzes login`.
   */
  loginInstruction(): string {
    this.sync(false);
    return this.state.kind === "active"
      ? `UPCommons refused the stored session. ${LOGIN}`
      : this.problem();
  }

  /** Re-reads the token file from disk immediately (e.g. right after the `login` tool finishes). */
  refresh(): void {
    this.sync(true);
  }

  /**
   * Registers a callback invoked on non-active → active session transitions
   * (from external `npx @m2gas/colzes login`, the `login` tool, or `refresh()`).
   * Returns an unsubscribe function.
   */
  onLogin(fn: () => void): () => void {
    this.loginListeners.add(fn);
    if (!this.stopped) this.startWatching();
    return () => {
      this.loginListeners.delete(fn);
    };
  }

  /** Starts renewing the token before it expires, for as long as the server runs. */
  keepAlive(renew: RenewToken): void {
    this.renew = renew;
    this.stopped = false;
    this.startWatching();
    this.schedule();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.closeWatcher();
  }

  private problem(): string {
    switch (this.state.kind) {
      case "none":
        return `Not logged in to UPCommons. ${LOGIN}`;
      case "unreadable":
        return `The stored UPCommons session can't be read. ${LOGIN}`;
      case "expired":
        return `The UPCommons session expired at ${new Date(this.state.expiresAt).toISOString()}. ${LOGIN}`;
      case "rejected":
        return `UPCommons no longer accepts the stored session (it may have been logged out). ${LOGIN}`;
      case "active":
        return "";
    }
  }

  private startWatching(): void {
    if (this.watcher || this.stopped) return;
    try {
      const watcher = watch(this.dataDir, { persistent: false }, (_event, filename) => {
        if (this.stopped) return;
        const name = filename === null || filename === undefined ? null : String(filename);
        if (name !== null && name !== SESSION_FILE) return;
        this.sync(true);
      });
      watcher.unref();
      watcher.on("error", () => {
        this.closeWatcher();
      });
      this.watcher = watcher;
    } catch {
      // Best-effort: dataDir may not exist yet or watching may be unavailable.
    }
  }

  private closeWatcher(): void {
    if (!this.watcher) return;
    try {
      this.watcher.close();
    } catch {
      // Ignore cleanup errors.
    }
    this.watcher = undefined;
  }

  /** Re-reads the token file if it changed on disk, and marks an expired token as such. */
  private sync(force: boolean): void {
    if (!this.watcher && !this.stopped) this.startWatching();
    const now = Date.now();
    const wasActive = this.state.kind === "active" && this.state.expiresAt > now;
    const mtime = sessionFileMtime(this.dataDir);
    if (mtime !== this.loadedMtime) {
      this.loadedMtime = mtime;
      const stored = mtime === undefined ? undefined : readSessionToken(this.dataDir);
      this.state = stored ? classify(stored.token) : { kind: "none" };
      this.schedule();
      if (!wasActive && this.state.kind === "active") this.notifyLogin();
    } else if (force) {
      // Re-read on watch events / explicit refresh in case two writes share a coarse mtime,
      // while avoiding un-rejecting the exact token UPCommons already refused.
      const stored = mtime === undefined ? undefined : readSessionToken(this.dataDir);
      const currentToken = "token" in this.state ? this.state.token : undefined;
      if (stored?.token !== currentToken) {
        this.state = stored ? classify(stored.token) : { kind: "none" };
        this.schedule();
        if (!wasActive && this.state.kind === "active") this.notifyLogin();
      } else if (this.state.kind === "active" && this.state.expiresAt <= now) {
        this.state = { ...this.state, kind: "expired" };
      }
    } else if (this.state.kind === "active" && this.state.expiresAt <= now) {
      this.state = { ...this.state, kind: "expired" };
    }
  }

  private notifyLogin(): void {
    for (const listener of [...this.loginListeners]) {
      try {
        listener();
      } catch {
        // Listener errors must never disrupt session state transitions.
      }
    }
  }

  private schedule(): void {
    if (!this.renew || this.stopped) return;
    clearTimeout(this.timer);
    let delay: number;
    if (this.state.kind === "active") {
      delay = this.state.expiresAt - this.renewBeforeMs - Date.now();
      delay = Math.max(delay, this.notBefore - performance.now(), 0);
    } else {
      // Nothing to renew: look again later, in case the student logs in meanwhile.
      delay = this.idleCheckMs;
    }
    this.timer = setTimeout(() => void this.tick(), delay);
    this.timer.unref();
  }

  private async tick(): Promise<void> {
    this.timer = undefined;
    this.sync(false);
    if (this.state.kind !== "active") return this.schedule();
    if (this.renewing) return;
    this.renewing = true;
    const { token } = this.state;
    try {
      const fresh = await this.renew!(token);
      this.notBefore = performance.now() + MIN_RENEW_GAP_MS;
      if (this.stopped) return;
      this.sync(false);
      // A login or logout while we were renewing wins over our renewal.
      if (!("token" in this.state) || this.state.token !== token) return;
      this.loadedMtime = writeSessionToken(this.dataDir, fresh);
      this.state = classify(fresh);
      const until = this.state.kind === "active" ? ` It now expires at ${new Date(this.state.expiresAt).toISOString()}.` : "";
      this.log(`Renewed the UPCommons session.${until}`);
    } catch (err) {
      if (this.stopped) return;
      if (err instanceof UpcommonsError && err.status === 401) {
        this.rejected(token);
        return;
      }
      this.log(`Could not renew the UPCommons session (${err instanceof Error ? err.message : String(err)}); retrying later.`);
      this.notBefore = performance.now() + this.retryDelayMs;
    } finally {
      this.renewing = false;
      if (!this.stopped) this.schedule();
    }
  }
}

/** A token's state from its JWT `exp` claim. The signature isn't ours to check; UPCommons does. */
function classify(token: string): State {
  const expiresAt = tokenExpiry(token);
  if (expiresAt === undefined) return { kind: "unreadable", token };
  return { kind: expiresAt > Date.now() ? "active" : "expired", token, expiresAt };
}

/**
 * When a UPCommons token expires (ms since epoch), from its JWT `exp` claim;
 * undefined when it has none readable. `colzes login` and `logout` use it too.
 */
export function tokenExpiry(token: string): number | undefined {
  const payload = token.split(".")[1];
  if (!payload) return undefined;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}
