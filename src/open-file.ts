import { spawn } from "node:child_process";

/** Opens a file in the student's default app. Resolves false when that isn't possible; never rejects. */
export type OpenFile = (path: string) => Promise<boolean>;

/** A launcher still running after this long counts as having opened the file (some wait for the browser). */
const SETTLE_MS = 1500;

/**
 * Opens with the system's own launcher, without a shell. Its output is ignored:
 * stdout belongs to the MCP connection. `COLZES_NO_OPEN` turns it off.
 */
export function openWithSystem(path: string, env: NodeJS.ProcessEnv = process.env, platform = process.platform): Promise<boolean> {
  const launcher = launcherFor(platform, env);
  if (env.COLZES_NO_OPEN || !launcher) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = spawn(launcher[0], [...launcher.slice(1), path], { env, stdio: "ignore", detached: platform !== "win32" });
    const timer = setTimeout(() => resolve(true), SETTLE_MS);
    const settle = (opened: boolean) => {
      clearTimeout(timer);
      resolve(opened);
    };
    child.once("error", () => settle(false));
    child.once("exit", (code) => settle(code === 0));
    child.unref();
  });
}

function launcherFor(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): [string, ...string[]] | undefined {
  if (platform === "darwin") return ["open"];
  if (platform === "win32") return ["rundll32", "url.dll,FileProtocolHandler"];
  // Without a display, xdg-open would look for a terminal browser.
  return env.DISPLAY || env.WAYLAND_DISPLAY ? ["xdg-open"] : undefined;
}
