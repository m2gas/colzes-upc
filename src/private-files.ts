import { chmodSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The one place that creates anything under the data dir. Restricted Exams
 * must stay with the student who downloaded them (ADR 0001), so everything
 * Colzes writes there is readable by the student's user only: dirs 0700,
 * files 0600, whatever the umask. `mkdir`/`open` modes are masked by the
 * umask, so every helper also sets the mode explicitly with `chmod`.
 *
 * On Windows POSIX modes don't apply: the helpers still create things but
 * never chmod, and the per-user AppData location protects them.
 */

/** Names Colzes itself keeps directly in the data dir. Nothing else there is Colzes'. */
export const STORE_FILE = "colzes.sqlite";
/** SQLite's sidecars of `STORE_FILE` (WAL mode, plus the rollback journal during some operations). */
export const STORE_SIDECARS = ["-wal", "-shm", "-journal"].map((suffix) => STORE_FILE + suffix);
/** Downloaded PDFs, one `<exam id>.pdf` each (plus a `.part` while one is being written). */
export const PDF_DIR = "pdfs";
export const SESSION_FILE = "session.json";

const PRIVATE_DIR = 0o700;
const PRIVATE_FILE = 0o600;
/** Group and world bits: what tightening removes. */
const SHARED_BITS = 0o077;

const posix = () => process.platform !== "win32";

/**
 * Makes sure the data dir exists. A dir Colzes creates now is 0700. One that
 * already exists is tightened only if it's Colzes' own (`isColzesOwnedDir`),
 * so a custom `COLZES_DATA_DIR` pointing at the student's own folder keeps its
 * mode. Then tightens Colzes' entries inside it (`tightenDataDirEntries`).
 */
export function ensureDataDir(dataDir: string): void {
  if (!existsSync(dataDir)) {
    // Parents Colzes has to create (e.g. a missing ~/.local/share) get 0700 too, as the XDG spec asks.
    mkdirSync(dataDir, { recursive: true, mode: PRIVATE_DIR });
    if (posix()) chmodSync(dataDir, PRIVATE_DIR);
  } else if (isColzesOwnedDir(dataDir)) {
    tighten(dataDir);
  }
  tightenDataDirEntries(dataDir);
}

/** A Colzes subfolder of the data dir (`pdfs/`): created 0700, or tightened if it exists. */
export function ensurePrivateDir(path: string): void {
  if (!existsSync(path)) {
    mkdirSync(path, { recursive: true, mode: PRIVATE_DIR });
    if (posix()) chmodSync(path, PRIVATE_DIR);
  } else {
    tighten(path);
  }
}

/** Writes a file readable by the student only (0600), even if it already existed with a looser mode. */
export function writePrivateFile(path: string, data: string | Uint8Array, flag: "w" | "wx" = "w"): void {
  writeFileSync(path, data, { mode: PRIVATE_FILE, flag });
  if (posix()) chmodSync(path, PRIVATE_FILE);
}

/** Creates an empty 0600 file if it's missing (so SQLite opens a file that is already private); else tightens it. */
export function ensurePrivateFile(path: string): void {
  if (!existsSync(path)) {
    closeSync(openSync(path, "a", PRIVATE_FILE));
    if (posix()) chmodSync(path, PRIVATE_FILE);
  } else {
    tighten(path);
  }
}

/**
 * Removes group/world access from Colzes' own entries in the data dir: the
 * store and its sidecars, `session.json` (and its temp files), `pdfs/` and the
 * files in it. Tightening only clears bits, so it never widens a mode (a 0400
 * file stays 0400). Symlinks and anything else are left alone, so nothing
 * outside the data dir is ever touched.
 */
export function tightenDataDirEntries(dataDir: string): void {
  if (!posix()) return;
  for (const name of readdirSync(dataDir)) {
    if (!isColzesEntry(name)) continue;
    const path = join(dataDir, name);
    if (name === PDF_DIR) {
      if (!tighten(path, "dir")) continue;
      for (const pdf of readdirSync(path)) tighten(join(path, pdf), "file");
    } else {
      tighten(path, "file");
    }
  }
}

/**
 * An existing data dir is Colzes' own when it holds Colzes' entries and
 * nothing else: either Colzes created it (a store, or the session `colzes
 * login` wrote), or it is the student's folder emptied of everything but
 * Colzes. An empty or mixed folder is the student's, so its mode is kept.
 */
function isColzesOwnedDir(dataDir: string): boolean {
  const names = readdirSync(dataDir);
  return names.length > 0 && names.every(isColzesEntry);
}

function isColzesEntry(name: string): boolean {
  return (
    name === STORE_FILE ||
    STORE_SIDECARS.includes(name) ||
    name === PDF_DIR ||
    name === SESSION_FILE ||
    (name.startsWith(`${SESSION_FILE}.`) && name.endsWith(".tmp"))
  );
}

/**
 * Clears group/world bits on `path` if it's a real file or dir of the expected
 * kind (never following a symlink). Returns whether it's that kind. A path that
 * vanished, or one Colzes may not chmod (owned by another user), is skipped:
 * tightening an old install must not stop the server from starting.
 */
function tighten(path: string, kind?: "file" | "dir"): boolean {
  if (!posix()) return true;
  try {
    const stat = lstatSync(path);
    const isKind = kind === "file" ? stat.isFile() : kind === "dir" ? stat.isDirectory() : !stat.isSymbolicLink();
    if (!isKind) return false;
    if (stat.mode & SHARED_BITS) chmodSync(path, stat.mode & 0o7777 & ~SHARED_BITS);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "EPERM") return false;
    throw err;
  }
}
