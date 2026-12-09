import { posix, win32 } from "node:path";

/**
 * Which installed browser `colzes login` opens. Pure: everything it needs from
 * the machine comes through `DetectSystem`, so tests use a fake filesystem/env.
 *
 * Order: `COLZES_BROWSER` (a name or a path), else the student's default
 * browser when it is Chrome, Brave or Firefox (read from `mimeapps.list` on
 * Linux and the registry on Windows; macOS has no cheap reliable source), else
 * Chrome, Brave, Firefox, then Edge and Chromium as free fallbacks.
 */

export type BrowserName = "chrome" | "brave" | "firefox" | "edge" | "chromium";

/** How we drive it: Chrome DevTools Protocol over a pipe, or WebDriver BiDi. */
export type Protocol = "cdp" | "bidi";

/** A sandboxed install that can't see `/tmp`; the temporary profile goes in a folder it can reach. */
export type Sandbox = { kind: "snap"; name: string } | { kind: "flatpak"; appId: string };

export interface FoundBrowser {
  name: BrowserName;
  executable: string;
  protocol: Protocol;
  sandbox?: Sandbox;
}

export interface DetectSystem {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  homedir: string;
  /** True if `path` is an existing file we may run. */
  isExecutable(path: string): boolean;
  /** `path` with symlinks resolved; `path` itself if that fails. */
  realpath(path: string): string;
  /** Up to `bytes` bytes of a file as text, or undefined if it can't be read. */
  readText(path: string, bytes?: number): string | undefined;
  /** Windows only: the output of `reg query` for the https UserChoice key, if available. */
  windowsHttpsChoice?(): string | undefined;
}

export const SUPPORTED_NAMES = ["chrome", "brave", "firefox"] as const;
/** Names `COLZES_BROWSER` accepts. */
export const KNOWN_NAMES: readonly BrowserName[] = ["chrome", "brave", "firefox", "edge", "chromium"];
const FALLBACK_ORDER: readonly BrowserName[] = KNOWN_NAMES;

const LABEL: Record<BrowserName, string> = {
  chrome: "Google Chrome",
  brave: "Brave",
  firefox: "Firefox",
  edge: "Microsoft Edge",
  chromium: "Chromium",
};

export function browserLabel(name: BrowserName): string {
  return LABEL[name];
}

/** Advice shared by every "no browser" error. */
export const BROWSER_ADVICE =
  "Install Google Chrome, Brave or Firefox, or set COLZES_BROWSER to `chrome`, `brave`, `firefox` " +
  "or the path of a browser's executable; then run `npx @m2gas/colzes login` again.";

export type Choice = { ok: true; browser: FoundBrowser } | { ok: false; error: string };

/** The browser to open for the login, or why there is none. */
export function chooseBrowser(sys: DetectSystem): Choice {
  const override = sys.env.COLZES_BROWSER?.trim();
  if (override) return chooseOverride(sys, override);
  const found = detectBrowsers(sys);
  const preferred = defaultBrowserName(sys);
  const pick =
    (preferred && found.find((b) => b.name === preferred)) ??
    FALLBACK_ORDER.map((name) => found.find((b) => b.name === name)).find((b) => b !== undefined);
  if (pick) return { ok: true, browser: pick };
  return { ok: false, error: `Could not find a browser for the login window. ${BROWSER_ADVICE}` };
}

function chooseOverride(sys: DetectSystem, value: string): Choice {
  const name = value.toLowerCase() as BrowserName;
  if (KNOWN_NAMES.includes(name)) {
    const found = detectBrowsers(sys).find((b) => b.name === name);
    if (found) return { ok: true, browser: found };
    return {
      ok: false,
      error: `COLZES_BROWSER=${value}, but ${LABEL[name]} wasn't found on this computer. Set COLZES_BROWSER to its executable's path instead, or to another of \`chrome\`, \`brave\`, \`firefox\`.`,
    };
  }
  if (!sys.isExecutable(value)) {
    return {
      ok: false,
      error: `COLZES_BROWSER=${value} is neither a browser name (\`chrome\`, \`brave\`, \`firefox\`) nor an executable file. ${BROWSER_ADVICE}`,
    };
  }
  return { ok: true, browser: describe(sys, value, nameFromPath(value)) };
}

/** Guesses the browser from an executable's file name; anything not Firefox-like is driven as Chromium. */
export function nameFromPath(path: string): BrowserName {
  const base = (path.split(/[\\/]/).pop() ?? path).toLowerCase();
  if (/firefox|librewolf|waterfox|floorp/.test(base)) return "firefox";
  if (base.includes("brave")) return "brave";
  if (base.includes("edge")) return "edge";
  if (base.includes("chrome") && !base.includes("chromium")) return "chrome";
  return "chromium";
}

/** Every supported browser found on this machine, at most one per name, in `FALLBACK_ORDER`. */
export function detectBrowsers(sys: DetectSystem): FoundBrowser[] {
  const found: FoundBrowser[] = [];
  for (const name of FALLBACK_ORDER) {
    const executable = candidates(sys, name).find((path) => sys.isExecutable(path));
    if (executable) found.push(describe(sys, executable, name));
  }
  return found;
}

function describe(sys: DetectSystem, found: string, name: BrowserName): FoundBrowser {
  const sandbox = sys.platform === "linux" ? sandboxOf(sys, found) : undefined;
  // Run a snap directly, not through a distro wrapper script: Ubuntu's
  // `/usr/bin/firefox` also rewrites the desktop's default-browser settings.
  const snapBin = sandbox?.kind === "snap" ? `/snap/bin/${sandbox.name}` : undefined;
  const executable = snapBin && sys.isExecutable(snapBin) ? snapBin : found;
  return { name, executable, protocol: name === "firefox" ? "bidi" : "cdp", ...(sandbox ? { sandbox } : {}) };
}

interface PlatformPaths {
  /** Names looked up on PATH (Linux). */
  path?: string[];
  fixed: string[];
  snap?: string;
  flatpak?: string;
}

function candidates(sys: DetectSystem, name: BrowserName): string[] {
  const p = platformPaths(sys, name);
  const list: string[] = [];
  for (const exe of p.path ?? []) list.push(...onPath(sys, exe));
  list.push(...p.fixed);
  if (p.snap) list.push(`/snap/bin/${p.snap}`);
  if (p.flatpak) {
    list.push(`/var/lib/flatpak/exports/bin/${p.flatpak}`);
    list.push(posix.join(sys.homedir, ".local/share/flatpak/exports/bin", p.flatpak));
  }
  return list;
}

function platformPaths(sys: DetectSystem, name: BrowserName): PlatformPaths {
  if (sys.platform === "win32") {
    const roots = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"]
      .map((v) => envValue(sys.env, v))
      .filter((v): v is string => !!v);
    const rel: Record<BrowserName, string> = {
      chrome: "Google\\Chrome\\Application\\chrome.exe",
      brave: "BraveSoftware\\Brave-Browser\\Application\\brave.exe",
      firefox: "Mozilla Firefox\\firefox.exe",
      edge: "Microsoft\\Edge\\Application\\msedge.exe",
      chromium: "Chromium\\Application\\chrome.exe",
    };
    return { fixed: roots.map((root) => win32.join(root, rel[name])) };
  }
  if (sys.platform === "darwin") {
    const app: Record<BrowserName, string> = {
      chrome: "Google Chrome.app/Contents/MacOS/Google Chrome",
      brave: "Brave Browser.app/Contents/MacOS/Brave Browser",
      firefox: "Firefox.app/Contents/MacOS/firefox",
      edge: "Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
      chromium: "Chromium.app/Contents/MacOS/Chromium",
    };
    return { fixed: ["/Applications", posix.join(sys.homedir, "Applications")].map((dir) => posix.join(dir, app[name])) };
  }
  const linux: Record<BrowserName, PlatformPaths> = {
    chrome: { path: ["google-chrome-stable", "google-chrome"], fixed: ["/opt/google/chrome/chrome"], flatpak: "com.google.Chrome" },
    brave: {
      path: ["brave-browser", "brave-browser-stable", "brave"],
      fixed: ["/opt/brave.com/brave/brave"],
      snap: "brave",
      flatpak: "com.brave.Browser",
    },
    firefox: { path: ["firefox"], fixed: ["/usr/lib/firefox/firefox", "/opt/firefox/firefox"], snap: "firefox", flatpak: "org.mozilla.firefox" },
    edge: { path: ["microsoft-edge-stable", "microsoft-edge"], fixed: ["/opt/microsoft/msedge/msedge"], flatpak: "com.microsoft.Edge" },
    chromium: { path: ["chromium", "chromium-browser"], fixed: [], snap: "chromium", flatpak: "org.chromium.Chromium" },
  };
  return linux[name];
}

function onPath(sys: DetectSystem, exe: string): string[] {
  return (sys.env.PATH ?? "")
    .split(":")
    .filter(Boolean)
    .map((dir) => posix.join(dir, exe));
}

/**
 * Snap and flatpak installs, which get a private `/tmp`. Catches `/snap/bin/x`,
 * symlinks to `snap`, flatpak export wrappers, and wrapper scripts that run a
 * snap (Ubuntu's `/usr/bin/firefox`).
 */
function sandboxOf(sys: DetectSystem, executable: string): Sandbox | undefined {
  const snapName = (s: string) => s.split(".")[0]!;
  const snapBin = /^\/snap\/bin\/([^/]+)$/.exec(executable);
  if (snapBin) return { kind: "snap", name: snapName(snapBin[1]!) };
  const real = sys.realpath(executable);
  if (real === "/usr/bin/snap" || real.endsWith("/snapd/snap")) {
    return { kind: "snap", name: snapName(executable.split("/").pop()!) };
  }
  const flatpakExport = /\/flatpak\/exports\/bin\/([^/]+)$/.exec(executable);
  if (flatpakExport) return { kind: "flatpak", appId: flatpakExport[1]! };
  const head = sys.readText(executable, 4096);
  if (head?.startsWith("#!")) {
    const snap = /\/snap\/bin\/([\w.-]+)/.exec(head);
    if (snap) return { kind: "snap", name: snapName(snap[1]!) };
  }
  return undefined;
}

/** The student's default browser, if it is one of the supported three and we can tell cheaply. */
export function defaultBrowserName(sys: DetectSystem): (typeof SUPPORTED_NAMES)[number] | undefined {
  let id: string | undefined;
  if (sys.platform === "linux") id = linuxDefaultDesktopId(sys);
  else if (sys.platform === "win32") id = windowsProgId(sys.windowsHttpsChoice?.());
  if (!id) return undefined;
  const lower = id.toLowerCase();
  if (lower.includes("brave")) return "brave";
  if (lower.includes("firefox")) return "firefox";
  if (lower.includes("chrome") && !lower.includes("chromium")) return "chrome";
  return undefined;
}

/**
 * The `x-scheme-handler/https` entry of the first `mimeapps.list` that has one,
 * in the XDG lookup order (desktop-specific file before the generic one in each
 * directory).
 */
export function linuxDefaultDesktopId(sys: DetectSystem): string | undefined {
  const { env, homedir } = sys;
  const configHome = env.XDG_CONFIG_HOME || posix.join(homedir, ".config");
  const dataHome = env.XDG_DATA_HOME || posix.join(homedir, ".local/share");
  const configDirs = (env.XDG_CONFIG_DIRS || "/etc/xdg").split(":").filter(Boolean);
  const dataDirs = (env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":").filter(Boolean);
  const desktops = (env.XDG_CURRENT_DESKTOP ?? "").toLowerCase().split(":").filter(Boolean);
  const dirs = [configHome, ...configDirs, posix.join(dataHome, "applications"), ...dataDirs.map((d) => posix.join(d, "applications"))];
  for (const dir of dirs) {
    for (const file of [...desktops.map((d) => `${d}-mimeapps.list`), "mimeapps.list"]) {
      const text = sys.readText(posix.join(dir, file));
      const id = text === undefined ? undefined : mimeappsHttpsDefault(text);
      if (id) return id;
    }
  }
  return undefined;
}

/** The `[Default Applications]` handler for https in a `mimeapps.list`, if any. */
export function mimeappsHttpsDefault(text: string): string | undefined {
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const header = /^\[(.+)\]$/.exec(line);
    if (header) {
      section = header[1]!;
      continue;
    }
    if (section !== "Default Applications") continue;
    const entry = /^x-scheme-handler\/https\s*=\s*(.*)$/.exec(line);
    if (entry) return entry[1]!.split(";").map((s) => s.trim()).find(Boolean);
  }
  return undefined;
}

/** The ProgId in `reg query …\UrlAssociations\https\UserChoice /v ProgId` output (`ChromeHTML`, `BraveHTML`, `FirefoxURL-…`). */
export function windowsProgId(regOutput: string | undefined): string | undefined {
  return regOutput ? /ProgId\s+REG_SZ\s+(\S+)/i.exec(regOutput)?.[1] : undefined;
}

function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}
