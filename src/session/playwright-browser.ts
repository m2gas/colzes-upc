import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Browser, BrowserContext, LaunchOptions } from "playwright-core";
import { AUTH_INFO_KEY, LoginError, type LoginBrowser, type LoginWindow, type PageAuthState } from "./login.js";

/**
 * The real `LoginBrowser`: a visible Chromium-family browser driven by
 * `playwright-core`, which ships no browser of its own. We use, in order:
 *
 * 1. the browser at `COLZES_BROWSER` (an executable path), if set;
 * 2. the student's installed Google Chrome, then Microsoft Edge (Playwright `channel`);
 * 3. a Chromium installed by `npx playwright install chromium`.
 *
 * Every login gets a fresh browser with a temporary profile, so the UPC SSO
 * cookies never outlive the login (ADR 0001). The profile, Playwright's own
 * temporary files and the browser's all go in one directory of ours, which is
 * deleted when the login ends, also on Ctrl-C (Playwright alone leaves empty
 * profile folders behind when a channel isn't installed). We only read the
 * UPCommons origin's `dsAuthInfo` entries; the password form on
 * `login.upc.edu` is never touched.
 *
 * Meant for the `colzes login` process only: it points the process's temp
 * directory (TMPDIR/TEMP/TMP) at that directory before loading Playwright.
 */
export function playwrightLoginBrowser(env: NodeJS.ProcessEnv = process.env): LoginBrowser {
  return {
    async open(url) {
      const workDir = mkdtempSync(join(tmpdir(), "colzes-login-"));
      const cleanUp = () => rmSync(workDir, { recursive: true, force: true });
      process.once("exit", cleanUp);
      for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = workDir;
      let browser: Browser | undefined;
      try {
        const { chromium } = await import("playwright-core");
        browser = await launch(chromium, env.COLZES_BROWSER);
        const context = await browser.newContext({ viewport: null });
        const page = await context.newPage();
        await page.goto(url);
        return new PlaywrightWindow(browser, context, new URL(url).origin, cleanUp);
      } catch (err) {
        await browser?.close().catch(() => {});
        cleanUp();
        throw err;
      }
    },
  };
}

type Chromium = (typeof import("playwright-core"))["chromium"];

const CHANNELS = ["chrome", "msedge"] as const;

async function launch(chromium: Chromium, executablePath: string | undefined): Promise<Browser> {
  const base: LaunchOptions = { headless: false };
  if (executablePath) {
    try {
      return await chromium.launch({ ...base, executablePath });
    } catch (err) {
      throw new LoginError(`Could not start the browser at COLZES_BROWSER=${executablePath}: ${firstLine(err)}`);
    }
  }
  for (const channel of CHANNELS) {
    try {
      return await chromium.launch({ ...base, channel });
    } catch {
      // not installed; try the next one
    }
  }
  try {
    return await chromium.launch(base);
  } catch {
    throw new LoginError(
      "Could not find a browser for the login window. Install Google Chrome (or Microsoft Edge), " +
        "or set COLZES_BROWSER to a Chromium-based browser's executable, " +
        "or run `npx playwright install chromium`; then run `colzes login` again.",
    );
  }
}

class PlaywrightWindow implements LoginWindow {
  private closed = false;

  constructor(
    private readonly browser: Browser,
    private readonly context: BrowserContext,
    private readonly origin: string,
    private readonly cleanUp: () => void,
  ) {
    browser.on("disconnected", () => void (this.closed = true));
    context.on("close", () => void (this.closed = true));
  }

  async readAuthState(): Promise<PageAuthState | null> {
    // The student closing the last tab counts as closing the window.
    if (this.closed || this.context.pages().length === 0) return null;
    try {
      const cookies = (await this.context.cookies(this.origin))
        .filter((c) => c.name === AUTH_INFO_KEY)
        .map(({ name, value }) => ({ name, value }));
      const storage: PageAuthState["storage"] = [];
      for (const page of this.context.pages()) {
        if (!page.url().startsWith(this.origin + "/")) continue;
        const values = await page
          .evaluate((key) => [localStorage.getItem(key), sessionStorage.getItem(key)], AUTH_INFO_KEY)
          .catch(() => []); // the page is navigating; look again next time
        for (const value of values) if (value) storage.push({ name: AUTH_INFO_KEY, value });
      }
      return { cookies, storage };
    } catch {
      return this.closed ? null : { cookies: [], storage: [] };
    }
  }

  async close(): Promise<void> {
    if (!this.closed) await this.context.clearCookies().catch(() => {});
    await this.browser.close().catch(() => {});
    this.cleanUp();
  }
}

function firstLine(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n")[0]!;
}
