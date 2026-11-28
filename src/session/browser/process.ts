import { spawn, type ChildProcess, type StdioOptions } from "node:child_process";

/**
 * A browser process we started. On POSIX it gets its own process group, so a
 * forced stop also reaches the real browser behind a wrapper script (Brave's
 * launcher runs `brave` as a child instead of exec'ing it). Ctrl-C therefore no
 * longer reaches the browser directly; `localLoginBrowser` handles the signal.
 */
export class BrowserProcess {
  readonly exited: Promise<void>;
  private hasExited = false;
  /** The last lines the browser wrote to stderr, for error messages. */
  private readonly stderrTail: string[] = [];
  private readonly stderrListeners: ((line: string) => void)[] = [];

  private constructor(readonly child: ChildProcess) {
    this.exited = new Promise<void>((resolve) => {
      child.once("exit", () => resolve());
      child.once("error", () => resolve());
    }).then(() => void (this.hasExited = true));
    let partial = "";
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      const lines = (partial + chunk).split("\n");
      partial = lines.pop() ?? "";
      for (const line of lines) {
        this.stderrTail.push(line);
        if (this.stderrTail.length > 20) this.stderrTail.shift();
        for (const listener of this.stderrListeners) listener(line);
      }
    });
  }

  static start(executable: string, args: string[], env: NodeJS.ProcessEnv, stdio: StdioOptions): BrowserProcess {
    const child = spawn(executable, args, { env, stdio, detached: process.platform !== "win32", windowsHide: false });
    return new BrowserProcess(child);
  }

  get running(): boolean {
    return !this.hasExited;
  }

  onStderrLine(listener: (line: string) => void): void {
    this.stderrListeners.push(listener);
  }

  /** Why the browser stopped or failed, from its own output (never page content). */
  lastOutput(): string {
    return this.stderrTail.filter((l) => l.trim()).slice(-3).join(" | ");
  }

  /** Waits up to `ms` for the browser to exit by itself, then kills it (its whole group on POSIX). */
  async stop(ms = 5000): Promise<void> {
    if (await this.waitForExit(ms)) return;
    this.kill("SIGKILL");
    await this.waitForExit(2000);
  }

  /** Synchronous, for `process.on("exit")`. */
  kill(signal: NodeJS.Signals = "SIGKILL"): void {
    if (this.hasExited || this.child.pid === undefined) return;
    try {
      if (process.platform === "win32") this.child.kill(signal);
      else process.kill(-this.child.pid, signal);
    } catch {
      // already gone
    }
  }

  private async waitForExit(ms: number): Promise<boolean> {
    if (this.hasExited) return true;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), ms)));
    const done = await Promise.race([this.exited.then(() => true as const), timeout]);
    clearTimeout(timer);
    return done;
  }
}

/** Rejects after `ms` with `message`; resolves with `promise` otherwise. */
export async function within<T>(promise: Promise<T>, ms: number, message: () => string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(message())), ms)));
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
