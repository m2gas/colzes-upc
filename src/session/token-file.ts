import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

/**
 * Where the student's UPCommons session token lives: `session.json` in the
 * per-user data directory, readable and writable by the student's user only
 * (0600). `colzes login` (ticket 07) writes it, `colzes logout` deletes it, and
 * the running server reads it and rewrites it on each renewal.
 *
 * The file holds only the UPCommons token: never a password, never UPC SSO
 * cookies (ADR 0001). Nothing in Colzes may log or return its contents.
 */
export const SESSION_FILE = "session.json";

export function sessionFilePath(dataDir: string): string {
  return join(dataDir, SESSION_FILE);
}

export interface StoredSession {
  token: string;
  /** The file's mtime, so a reader can tell when someone else (login, logout) changed it. */
  mtimeMs: number;
}

/**
 * Saves the token atomically (temp file + rename) with user-only permissions.
 * Returns the new file's mtime.
 */
export function writeSessionToken(dataDir: string, token: string): number {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const path = sessionFilePath(dataDir);
  const tmp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify({ token, saved_at: new Date().toISOString() }) + "\n", { mode: 0o600, flag: "wx" });
    chmodSync(tmp, 0o600); // the umask can't widen it, but be explicit
    renameSync(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
  return statSync(path).mtimeMs;
}

/** The stored token, or undefined when there is none (or the file is unreadable). */
export function readSessionToken(dataDir: string): StoredSession | undefined {
  const path = sessionFilePath(dataDir);
  try {
    const { mtimeMs } = statSync(path);
    const parsed = JSON.parse(readFileSync(path, "utf8")) as { token?: unknown };
    return typeof parsed.token === "string" && parsed.token ? { token: parsed.token, mtimeMs } : undefined;
  } catch {
    return undefined;
  }
}

/** The stored file's mtime, or undefined when there is none. Cheap enough to call per request. */
export function sessionFileMtime(dataDir: string): number | undefined {
  try {
    return statSync(sessionFilePath(dataDir)).mtimeMs;
  } catch {
    return undefined;
  }
}

/** Removes the stored token (`colzes logout`). */
export function deleteSessionToken(dataDir: string): void {
  rmSync(sessionFilePath(dataDir), { force: true });
}
