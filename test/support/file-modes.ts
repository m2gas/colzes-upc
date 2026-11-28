import { chmodSync, lstatSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { onTestFinished } from "vitest";

/**
 * Filesystem checks for "the data dir is the student's only" (ADR 0001). File
 * modes can't be seen through the MCP boundary, so, like ticket 06's
 * `session.json` mode check, these read the disk. They walk whatever is there
 * instead of naming the store's layout.
 */

/** Runs the rest of the test under `mask` (e.g. 0o002, a common desktop default); restored afterwards. */
export function useUmask(mask: number): void {
  const previous = process.umask(mask);
  onTestFinished(() => void process.umask(previous));
}

export interface EntryMode {
  /** Path relative to the walked dir; "." is the dir itself. */
  path: string;
  kind: "dir" | "file" | "other";
  /** Permission bits (`mode & 0o777`). */
  mode: number;
}

/** Every entry under `dir` (and `dir` itself), never following symlinks. */
export function modesUnder(dir: string): EntryMode[] {
  const out: EntryMode[] = [];
  const walk = (path: string) => {
    const stat = lstatSync(path);
    const kind = stat.isDirectory() ? "dir" : stat.isFile() ? "file" : "other";
    out.push({ path: relative(dir, path) || ".", kind, mode: stat.mode & 0o777 });
    if (kind === "dir") for (const name of readdirSync(path).sort()) walk(join(path, name));
  };
  walk(dir);
  return out;
}

/** The entries that other local users could reach (any group or world bit). */
export function sharedEntries(dir: string): EntryMode[] {
  return modesUnder(dir).filter((e) => e.mode & 0o077);
}

/**
 * Makes everything under `dir` group-writable and world-readable (dirs 0775,
 * files 0664), as an older Colzes left a data dir it created under umask 0002.
 */
export function loosenModes(dir: string): void {
  for (const entry of modesUnder(dir).reverse()) {
    if (entry.kind === "other") continue;
    chmodSync(join(dir, entry.path), entry.kind === "dir" ? 0o775 : 0o664);
  }
}

/** Octal for readable failure messages ("700", "600"). */
export const octal = (mode: number) => mode.toString(8);
