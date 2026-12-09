import { describe, expect, it } from "vitest";
import { chooseBrowser, type DetectSystem } from "../src/session/browser/detect.js";
import { localLoginBrowser } from "../src/session/browser/index.js";

/**
 * Which browser `colzes login` opens. This is the one place besides UPCommons
 * that depends on the machine, so detection is a pure function of a
 * `DetectSystem` and is tested here directly with a fake filesystem and
 * environment (an exception to the MCP-boundary rule, see test/README). No
 * browser is ever launched.
 */

interface FakeMachine {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Executables; a string value is the file's text (a wrapper script). */
  executables?: Record<string, true | string>;
  /** Other readable files (mimeapps.list). */
  files?: Record<string, string>;
  symlinks?: Record<string, string>;
  windowsHttpsChoice?: string;
}

const HOME = "/home/student";
const LINUX_PATH = "/usr/local/bin:/usr/bin:/bin:/snap/bin";

function machine(m: FakeMachine): DetectSystem {
  const executables = m.executables ?? {};
  return {
    platform: m.platform ?? "linux",
    env: m.env ?? { PATH: LINUX_PATH },
    homedir: m.platform === "win32" ? "C:\\Users\\student" : m.platform === "darwin" ? "/Users/student" : HOME,
    isExecutable: (path) => path in executables,
    realpath: (path) => m.symlinks?.[path] ?? path,
    readText: (path) => {
      const exe = executables[path];
      return typeof exe === "string" ? exe : m.files?.[path];
    },
    windowsHttpsChoice: () => m.windowsHttpsChoice,
  };
}

const UBUNTU_FIREFOX_WRAPPER = "#!/bin/sh\nif ! [ -x /snap/bin/firefox ]; then\n  exit 1\nfi\nexec /snap/bin/firefox \"$@\"\n";

/** The maintainer's machine: Brave from Brave's .deb, Firefox as Ubuntu's snap. */
const BRAVE_AND_SNAP_FIREFOX = {
  "/usr/bin/brave-browser": "#!/bin/bash\nexec /opt/brave.com/brave/brave-browser \"$@\"\n",
  "/opt/brave.com/brave/brave": true,
  "/usr/bin/firefox": UBUNTU_FIREFOX_WRAPPER,
  "/snap/bin/firefox": true,
} as const;

const mimeapps = (desktopId: string) => `[Added Associations]\nx-scheme-handler/https=other.desktop;\n\n[Default Applications]\nx-scheme-handler/http=${desktopId}\nx-scheme-handler/https=${desktopId}\n`;

function chosen(m: FakeMachine) {
  const choice = chooseBrowser(machine(m));
  if (!choice.ok) throw new Error(choice.error);
  return choice.browser;
}

describe("choosing the login browser", () => {
  it("opens the student's default browser when it is one of Chrome, Brave or Firefox", () => {
    const executables = { ...BRAVE_AND_SNAP_FIREFOX, "/usr/bin/google-chrome-stable": true } as const;
    expect(chosen({ executables, files: { [`${HOME}/.config/mimeapps.list`]: mimeapps("brave-browser.desktop") } })).toEqual({
      name: "brave",
      executable: "/usr/bin/brave-browser",
      protocol: "cdp",
    });
    expect(chosen({ executables, files: { [`${HOME}/.config/mimeapps.list`]: mimeapps("firefox_firefox.desktop") } })).toMatchObject({
      name: "firefox",
      protocol: "bidi",
    });
    expect(chosen({ executables, files: { "/usr/share/applications/mimeapps.list": mimeapps("google-chrome.desktop") } })).toMatchObject({
      name: "chrome",
      executable: "/usr/bin/google-chrome-stable",
    });
  });

  it("otherwise tries Chrome, then Brave, then Firefox", () => {
    const all = { ...BRAVE_AND_SNAP_FIREFOX, "/opt/google/chrome/chrome": true } as const;
    expect(chosen({ executables: all }).name).toBe("chrome");
    expect(chosen({ executables: BRAVE_AND_SNAP_FIREFOX }).name).toBe("brave");
    expect(chosen({ executables: { "/snap/bin/firefox": true } }).name).toBe("firefox");
    // A default that isn't one of the three doesn't change the order.
    const files = { [`${HOME}/.config/mimeapps.list`]: mimeapps("org.gnome.Epiphany.desktop") };
    expect(chosen({ executables: BRAVE_AND_SNAP_FIREFOX, files }).name).toBe("brave");
  });

  it("follows the XDG lookup order for the default: the user's own list, desktop-specific first", () => {
    const files = {
      [`${HOME}/.config/gnome-mimeapps.list`]: mimeapps("firefox.desktop"),
      [`${HOME}/.config/mimeapps.list`]: mimeapps("brave-browser.desktop"),
      "/usr/share/applications/mimeapps.list": mimeapps("google-chrome.desktop"),
    };
    const env = { PATH: LINUX_PATH, XDG_CURRENT_DESKTOP: "ubuntu:GNOME" };
    expect(chosen({ env, executables: BRAVE_AND_SNAP_FIREFOX, files }).name).toBe("firefox");
    expect(chosen({ executables: BRAVE_AND_SNAP_FIREFOX, files }).name).toBe("brave");
  });

  it("runs a snap Firefox directly (not Ubuntu's wrapper script) and marks it sandboxed, so the profile goes where the snap can see it", () => {
    expect(chosen({ executables: { "/usr/bin/firefox": UBUNTU_FIREFOX_WRAPPER, "/snap/bin/firefox": true } })).toEqual({
      name: "firefox",
      executable: "/snap/bin/firefox",
      protocol: "bidi",
      sandbox: { kind: "snap", name: "firefox" },
    });
    expect(chosen({ executables: { "/usr/bin/chromium": true }, symlinks: { "/usr/bin/chromium": "/usr/bin/snap" } }).sandbox).toEqual({
      kind: "snap",
      name: "chromium",
    });
  });

  it("finds a distro Firefox, and flatpak installs (system and per-user)", () => {
    expect(chosen({ executables: { "/usr/lib/firefox/firefox": true } })).toEqual({
      name: "firefox",
      executable: "/usr/lib/firefox/firefox",
      protocol: "bidi",
    });
    expect(chosen({ executables: { "/var/lib/flatpak/exports/bin/org.mozilla.firefox": true } }).sandbox).toEqual({
      kind: "flatpak",
      appId: "org.mozilla.firefox",
    });
    expect(chosen({ executables: { [`${HOME}/.local/share/flatpak/exports/bin/com.brave.Browser`]: true } })).toMatchObject({
      name: "brave",
      sandbox: { kind: "flatpak", appId: "com.brave.Browser" },
    });
  });

  it("falls back to Edge, then Chromium", () => {
    expect(chosen({ executables: { "/usr/bin/microsoft-edge-stable": true, "/usr/bin/chromium": true } }).name).toBe("edge");
    expect(chosen({ executables: { "/usr/bin/chromium": true } })).toMatchObject({ name: "chromium", protocol: "cdp" });
  });

  it("on Windows, looks in Program Files and the user's AppData, and reads the default from the registry", () => {
    const env = { ProgramFiles: "C:\\Program Files", "ProgramFiles(x86)": "C:\\Program Files (x86)", LOCALAPPDATA: "C:\\Users\\student\\AppData\\Local" };
    const executables = {
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe": true,
      "C:\\Users\\student\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe": true,
      "C:\\Program Files\\Mozilla Firefox\\firefox.exe": true,
    } as const;
    const reg = (progId: string) => `\r\nHKEY_CURRENT_USER\\Software\\...\\UserChoice\r\n    ProgId    REG_SZ    ${progId}\r\n`;
    expect(chosen({ platform: "win32", env, executables })).toMatchObject({
      name: "brave",
      executable: "C:\\Users\\student\\AppData\\Local\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
    });
    expect(chosen({ platform: "win32", env, executables, windowsHttpsChoice: reg("FirefoxURL-308046B0AF4A39CB") })).toMatchObject({
      name: "firefox",
      executable: "C:\\Program Files\\Mozilla Firefox\\firefox.exe",
    });
    // Edge as the default is not one of the three, so Brave still wins.
    expect(chosen({ platform: "win32", env, executables, windowsHttpsChoice: reg("MSEdgeHTM") }).name).toBe("brave");
  });

  it("on macOS, looks in /Applications and ~/Applications", () => {
    expect(chosen({ platform: "darwin", executables: { "/Users/student/Applications/Firefox.app/Contents/MacOS/firefox": true } })).toMatchObject({
      name: "firefox",
      protocol: "bidi",
    });
    expect(
      chosen({
        platform: "darwin",
        executables: {
          "/Applications/Firefox.app/Contents/MacOS/firefox": true,
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome": true,
        },
      }).name,
    ).toBe("chrome");
  });
});

describe("COLZES_BROWSER", () => {
  const files = { [`${HOME}/.config/mimeapps.list`]: mimeapps("brave-browser.desktop") };

  it("takes a browser name, over the default", () => {
    const env = { PATH: LINUX_PATH, COLZES_BROWSER: "Firefox" };
    expect(chosen({ env, executables: BRAVE_AND_SNAP_FIREFOX, files })).toMatchObject({ name: "firefox", executable: "/snap/bin/firefox" });
  });

  it("takes an executable path, and drives it as Firefox or as Chromium from its name", () => {
    const executables = { ...BRAVE_AND_SNAP_FIREFOX, "/opt/firefox-dev/firefox": true, "/opt/vivaldi/vivaldi": true } as const;
    expect(chosen({ env: { COLZES_BROWSER: "/opt/firefox-dev/firefox" }, executables, files })).toEqual({
      name: "firefox",
      executable: "/opt/firefox-dev/firefox",
      protocol: "bidi",
    });
    expect(chosen({ env: { COLZES_BROWSER: "/opt/vivaldi/vivaldi" }, executables, files })).toMatchObject({ protocol: "cdp" });
    expect(chosen({ env: { COLZES_BROWSER: "/usr/bin/firefox" }, executables, files })).toMatchObject({
      executable: "/snap/bin/firefox",
      sandbox: { kind: "snap", name: "firefox" },
    });
  });

  it("explains a name that isn't installed, and a path that isn't an executable", () => {
    const missing = chooseBrowser(machine({ env: { PATH: LINUX_PATH, COLZES_BROWSER: "chrome" }, executables: BRAVE_AND_SNAP_FIREFOX }));
    expect(missing).toEqual({ ok: false, error: expect.stringMatching(/COLZES_BROWSER=chrome.*Google Chrome wasn't found/) });
    const bad = chooseBrowser(machine({ env: { COLZES_BROWSER: "/nope/browser" }, executables: BRAVE_AND_SNAP_FIREFOX }));
    expect(bad).toEqual({ ok: false, error: expect.stringMatching(/COLZES_BROWSER=\/nope\/browser.*`chrome`, `brave`, `firefox`/) });
  });
});

describe("no supported browser", () => {
  it("says to install Chrome, Brave or Firefox, or to set COLZES_BROWSER, without launching anything", async () => {
    const browser = localLoginBrowser({ system: machine({ executables: {} }) });
    const error = /Install Google Chrome, Brave or Firefox, or set COLZES_BROWSER to `chrome`, `brave`, `firefox` or the path of a browser's executable.*npx @m2gas\/colzes login/;
    await expect(browser.open("https://upcommons.upc.edu/login")).rejects.toThrow(error);
    await expect(browser.open("https://upcommons.upc.edu/login")).rejects.toMatchObject({ name: "LoginError" });
  });
});
