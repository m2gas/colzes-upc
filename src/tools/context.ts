import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ExamReader } from "../exams/reader.js";
import type { LiveLookup } from "../live-lookup.js";
import type { OpenFile } from "../open-file.js";
import type { PracticeExamSessionStore } from "../practice-exam-session.js";
import type { LoginToolResult } from "../session/login.js";
import type { Session } from "../session/session.js";
import type { Store } from "../store/store.js";
import type { UpcommonsClient } from "../upcommons/client.js";

export type { LoginToolResult };

/** What every tool may use. Add dependencies here, not as module globals. */
export interface ToolContext {
  store: Store;
  upcommons: UpcommonsClient;
  /** The student's UPCommons session: whether restricted Exams can be read, and why not. */
  session: Session;
  /**
   * The one Exam reader every tool shares (get_exam, the PDF resource, sync_subject),
   * so simultaneous reads of the same Exam share one download.
   */
  reader: ExamReader;
  /** find_subjects' fallback to UPCommons for Subjects missing from the index (ticket 14). */
  liveLookup: LiveLookup;
  /** Where save_practice_exam saves by default, how it opens the file, and the session registry for on-demand solutions. */
  practiceExams: { defaultDir: string; open: OpenFile; registry?: PracticeExamSessionStore };
  /** Runs the interactive browser login flow (ADR 0001). Optional when unavailable or unwired. */
  login?: () => Promise<LoginToolResult>;
}

/** One tool per file: `export const registerX: RegisterTool = (server, ctx) => server.registerTool(...)`. */
export type RegisterTool = (server: McpServer, ctx: ToolContext) => void;

/** Tool result carrying structured data (validated by the tool's outputSchema) plus a JSON text copy. */
export function structured<T extends Record<string, unknown>>(data: T) {
  return {
    structuredContent: data,
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}
