import { homedir } from "node:os";
import { join } from "node:path";

/** Standard per-user data folder for Colzes; `COLZES_DATA_DIR` overrides it. */
export function defaultDataDir(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  if (env.COLZES_DATA_DIR) return env.COLZES_DATA_DIR;
  if (platform === "win32") return join(env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "colzes");
  if (platform === "darwin") return join(homedir(), "Library", "Application Support", "colzes");
  return join(env.XDG_DATA_HOME || join(homedir(), ".local", "share"), "colzes");
}

/** Where Practice Exams go when the agent names no folder: visible, so the student can find them. */
export const defaultPracticeExamDir = (): string => join(homedir(), "Colzes");
