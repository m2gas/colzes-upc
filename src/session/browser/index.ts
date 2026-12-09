import { execFileSync } from "node:child_process";
import { accessSync, closeSync, constants, mkdirSync, mkdtempSync, openSync, readSync, realpathSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { LoginError, type LoginBrowser, type LoginWindow } from "../login.js";
import { openChromium } from "./chromium.js";
import { browserLabel, chooseBrowser, type DetectSystem, type FoundBrowser } from "./detect.js";
import { openFirefox } from "./firefox.js";
import type { BrowserProcess } from "./process.js";

/**
 * The real `LoginBrowser`: the student's own Chrome, Brave or Firefox (see
 * `detect.ts` for which), with no browser library and no bundled browser.
 * Chromium-family browsers are driven over CDP on a pipe, Firefox over WebDriver
 * BiDi.
 *
 * Every login gets a fresh temporary directory (`colzes-login-*`) holding the
 * browser profile and the browser's own temp files, so the UPC SSO cookies
 * never outlive the login (ADR 0001). The student's real profile is never
 * opened: the browser runs as a separate instance on that directory. It's
 * deleted when the login ends, and on Ctrl-C. We only read the UPCommons
 * origin's `dsAuthInfo` entries; the password form on `login.upc.edu` is never
 * touched.
 */
export interface LocalBrowserOptions {
  env?: NodeJS.ProcessEnv;
  /** For the maintainer's smoke check only; a student needs to see the window. */
  headless?: boolean;
  log?: (line: string) => void;
  /** Overrides the real machine, for tests. */
  system?: DetectSystem;
  /**
   * Install SIGINT/SIGTERM/SIGHUP listeners that stop the browser, delete the
   * temp dir and call `process.exit(...)`. Default `true` (for CLI `npx @m2gas/colzes login`);
   * pass `false` from the MCP server so interactive login does not hijack server shutdown.
   */
  exitOnSignal?: boolean;
}

export function localLoginBrowser(options: LocalBrowserOptions = {}): LoginBrowser & {
  /** The browser `open` would use, or why there is none. */
  choose(): ReturnType<typeof chooseBrowser>;
} {
  const env = options.env ?? process.env;
  const choose = () => chooseBrowser(options.system ?? realSystem(env));
  return {
    choose,
    async open(url) {
      const choice = choose();
      if (!choice.ok) throw new LoginError(choice.error);
      return openWith(choice.browser, url, options);
    },
  };
}

export type LocalWindow = LoginWindow & {
  /** The open tabs. Not used by `login()`; the smoke check reads it. */
  pages(): Promise<{ url: string; title: string }[]>;
  /** The temporary directory holding the profile (deleted by `close`). */
  readonly workDir: string;
  readonly browser: FoundBrowser;
};

async function openWith(browser: FoundBrowser, url: string, options: LocalBrowserOptions): Promise<LocalWindow> {
  const label = browserLabel(browser.name);
  options.log?.(`Using ${label} (${browser.executable}) with a fresh temporary profile.`);
  const base = profileBase(browser);
  mkdirSync(base, { recursive: true });
  const workDir = mkdtempSync(join(base, "colzes-login-"));
  const profileDir = join(workDir, "profile");
  const tmp = join(workDir, "tmp");
  mkdirSync(profileDir);
  mkdirSync(tmp);

  const exitOnSignal = options.exitOnSignal ?? true;
  let proc: BrowserProcess | undefined;
  const removeDir = () => rmSync(workDir, { recursive: true, force: true, maxRetries: 3 });
  const onExit = () => {
    proc?.kill();
    removeDir();
  };
  const onSignal = (signal: NodeJS.Signals) => {
    proc?.kill();
    void (proc?.stop(2000) ?? Promise.resolve()).finally(() => {
      removeDir();
      process.exit(signal === "SIGINT" ? 130 : signal === "SIGHUP" ? 129 : 143);
    });
  };
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  process.once("exit", onExit);
  if (exitOnSignal) {
    for (const s of signals) process.on(s, onSignal);
  }
  const cleanUp = () => {
    process.off("exit", onExit);
    if (exitOnSignal) {
      for (const s of signals) process.off(s, onSignal);
    }
    removeDir();
  };

  const launch = {
    executable: browser.executable,
    profileDir,
    env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp },
    url,
    headless: options.headless ?? false,
    started: (p: BrowserProcess) => void (proc = p),
  };
  let window: LoginWindow & { pages(): Promise<{ url: string; title: string }[]> };
  try {
    window = browser.protocol === "bidi" ? await openFirefox(launch) : await openChromium(launch);
  } catch (err) {
    await proc?.stop(0);
    cleanUp();
    throw new LoginError(
      `Could not start ${label} at ${browser.executable}: ${firstLine(err)}. ` +
        "Run `npx @m2gas/colzes login` again, or choose another browser with COLZES_BROWSER " +
        "(`chrome`, `brave`, `firefox` or a browser's executable path).",
    );
  }
  return {
    workDir,
    browser,
    pages: () => window.pages(),
    readAuthState: () => window.readAuthState(),
    async close() {
      try {
        await window.close();
      } finally {
        cleanUp();
      }
    },
  };
}

/** Snap and flatpak browsers have a private `/tmp`, so their profile goes in a folder they can reach. */
function profileBase(browser: FoundBrowser): string {
  if (browser.sandbox?.kind === "snap") return join(homedir(), "snap", browser.sandbox.name, "common");
  if (browser.sandbox?.kind === "flatpak") return join(homedir(), ".var", "app", browser.sandbox.appId, "cache");
  return tmpdir();
}

const WINDOWS_HTTPS_CHOICE = "HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice";

/** The real machine, for `chooseBrowser`. */
export function realSystem(env: NodeJS.ProcessEnv): DetectSystem {
  const platform = process.platform;
  return {
    platform,
    env,
    homedir: homedir(),
    isExecutable(path) {
      try {
        if (!statSync(path).isFile()) return false;
        if (platform !== "win32") accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    },
    realpath(path) {
      try {
        return realpathSync(path);
      } catch {
        return path;
      }
    },
    readText(path, bytes = 65_536) {
      let fd: number | undefined;
      try {
        fd = openSync(path, "r");
        const buffer = Buffer.alloc(bytes);
        const n = readSync(fd, buffer, 0, bytes, 0);
        return buffer.subarray(0, n).toString("utf8");
      } catch {
        return undefined;
      } finally {
        if (fd !== undefined) closeSync(fd);
      }
    },
    windowsHttpsChoice() {
      if (platform !== "win32") return undefined;
      try {
        return execFileSync("reg", ["query", WINDOWS_HTTPS_CHOICE, "/v", "ProgId"], {
          encoding: "utf8",
          timeout: 3000,
          windowsHide: true,
          stdio: ["ignore", "pipe", "ignore"],
        });
      } catch {
        return undefined;
      }
    },
  };
}

function firstLine(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n")[0]!;
}
