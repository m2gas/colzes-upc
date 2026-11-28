import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolContext } from "../tools/context.js";
import { registerPracticeExam } from "./practice-exam.js";

/** One prompt per file, registered like the tools. Its text lives in a separate `*-text.ts` module. */
export type RegisterPrompt = (server: McpServer, ctx: ToolContext) => void;

/** Every prompt the server offers. New prompt: add a file in this folder and one line here. */
export const PROMPTS: RegisterPrompt[] = [
  registerPracticeExam,
];
