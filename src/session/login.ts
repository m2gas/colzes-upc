import { UpcommonsError, type UpcommonsClient } from "../upcommons/client.js";
import { tokenExpiry } from "./session.js";
import { deleteSessionToken, readSessionToken, writeSessionToken } from "./token-file.js";

/**
 * `colzes login` and `colzes logout` (ADR 0001).
 *
 * Login opens a browser window at UPCommons, the student signs in there through
 * UPC's SSO (password and two-factor go to `login.upc.edu`, never to Colzes),
 * and we read the UPCommons session token the UPCommons web app keeps in its
 * `dsAuthInfo` cookie / storage. Only that token is stored, through ticket 06's
 * token file; SSO cookies and the browser profile are never kept.
 *
 * The browser sits behind `LoginBrowser`, so everything here is tested with a
 * fake window; `playwright-browser.ts` is the real one.
 */

/** Opens a fresh, temporary browser for one login. */
export interface LoginBrowser {
  open(url: string): Promise<LoginWindow>;
}

export interface LoginWindow {
  /**
   * What the UPCommons web app has stored so far (its own origin only), or
   * null once the student closed the window.
   */
  readAuthState(): Promise<PageAuthState | null>;
  /** Closes the browser and deletes its temporary profile (cookies included). */
  close(): Promise<void>;
}

/** Cookies and web-storage entries of the UPCommons origin, as name/value pairs. */
export interface PageAuthState {
  cookies: { name: string; value: string }[];
  storage: { name: string; value: string }[];
}

/** Where the UPCommons web app (DSpace Angular) keeps its auth token. */
export const AUTH_INFO_KEY = "dsAuthInfo";

/**
 * The UPCommons session token in the page state, if the student has signed in:
 * the `accessToken` of the `dsAuthInfo` cookie or storage entry, a JSON object
 * (URL-encoded in the cookie). Everything else in the state is ignored.
 */
export function extractUpcommonsToken(state: PageAuthState): string | undefined {
  for (const { name, value } of [...state.cookies, ...state.storage]) {
    if (name !== AUTH_INFO_KEY) continue;
    const token = accessTokenOf(value);
    if (token) return token;
  }
  return undefined;
}

function accessTokenOf(raw: string): string | undefined {
  const candidates = [raw];
  try {
    candidates.push(decodeURIComponent(raw));
  } catch {
    // not URL-encoded
  }
  for (const text of candidates) {
    try {
      const { accessToken } = JSON.parse(text) as { accessToken?: unknown };
      if (typeof accessToken === "string" && accessToken.trim()) return accessToken.trim();
    } catch {
      // not JSON in this form
    }
  }
  return undefined;
}

/** The UPCommons web app's login page for an API root such as `https://upcommons.upc.edu/server/api`. */
export function loginPageFor(apiUrl: string): string {
  return new URL("/login", apiUrl).toString();
}

export class LoginError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LoginError";
  }
}

export interface LoginOptions {
  dataDir: string;
  /** Used to check the captured token before storing it (`authn/status`). */
  upcommons: Pick<UpcommonsClient, "sessionStatus">;
  browser: LoginBrowser;
  /** The UPCommons login page to open (`loginPageFor`). */
  loginUrl: string;
  /** How often to look at the page state. Default 1 s. */
  pollMs?: number;
  /** Give up after this long without a login. Default 10 minutes. */
  timeoutMs?: number;
  log?: (line: string) => void;
}

export interface LoginResult {
  /** When the stored token expires. The MCP server renews it while it runs. */
  expiresAt: Date;
}

/**
 * Opens the browser, waits until the student has signed in to UPCommons,
 * checks the token with UPCommons, stores it and closes the browser (always,
 * also on failure). Never logs the token.
 */
export async function login(options: LoginOptions): Promise<LoginResult> {
  const { dataDir, upcommons, browser, loginUrl } = options;
  const pollMs = options.pollMs ?? 1000;
  const timeoutMs = options.timeoutMs ?? 10 * 60_000;
  const log = options.log ?? (() => {});

  log(`Opening a browser window at ${loginUrl}. Sign in there with your UPC account (including the two-factor step); Colzes never sees your password.`);
  const window = await browser.open(loginUrl);
  try {
    const deadline = Date.now() + timeoutMs;
    /** Tokens UPCommons refused, so a stale one in the page isn't checked again on every poll. */
    const refused = new Set<string>();
    for (;;) {
      const state = await window.readAuthState();
      if (state === null) throw new LoginError("The browser window was closed before the login finished. Run `colzes login` again.");
      const token = extractUpcommonsToken(state);
      if (token && !refused.has(token)) {
        const expiresAt = tokenExpiry(token);
        if (expiresAt !== undefined && expiresAt > Date.now() && (await upcommons.sessionStatus(token)).authenticated) {
          writeSessionToken(dataDir, token);
          return { expiresAt: new Date(expiresAt) };
        }
        refused.add(token);
        log("UPCommons did not accept the session found in the browser yet; still waiting for the login to finish.");
      }
      if (Date.now() >= deadline) {
        throw new LoginError(`No UPCommons login within ${duration(timeoutMs)}. Run \`colzes login\` again.`);
      }
      await sleep(pollMs);
    }
  } finally {
    await window.close();
  }
}

export interface LogoutOptions {
  dataDir: string;
  upcommons: Pick<UpcommonsClient, "logout">;
}

export type LogoutResult =
  /** There was no stored session; nothing to do. */
  | { outcome: "not_logged_in" }
  /** UPCommons ended the session (or it had already ended there), and the stored token is gone. */
  | { outcome: "logged_out" }
  /** The stored token is gone, but UPCommons could not be told; the session there ends by itself within 30 minutes. */
  | { outcome: "deleted_locally"; reason: string };

/**
 * Ends the session at UPCommons, then deletes the stored token. The token is
 * deleted even when UPCommons can't be reached: removing it from the machine
 * is what the student asked for.
 */
export async function logout({ dataDir, upcommons }: LogoutOptions): Promise<LogoutResult> {
  const stored = readSessionToken(dataDir);
  if (!stored) {
    deleteSessionToken(dataDir); // an unreadable file, if any
    return { outcome: "not_logged_in" };
  }
  const expiresAt = tokenExpiry(stored.token);
  let result: LogoutResult = { outcome: "logged_out" };
  // An expired or unreadable token is no longer a session at UPCommons: nothing to end there.
  if (expiresAt !== undefined && expiresAt > Date.now()) {
    try {
      await upcommons.logout(stored.token);
    } catch (err) {
      // 401: UPCommons already doesn't accept it, which is what logging out wants.
      if (!(err instanceof UpcommonsError && err.status === 401)) {
        result = { outcome: "deleted_locally", reason: err instanceof Error ? err.message : String(err) };
      }
    }
  }
  deleteSessionToken(dataDir);
  return result;
}

function duration(ms: number): string {
  return ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 1000)} seconds`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
