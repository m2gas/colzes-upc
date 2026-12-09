import { z } from "zod";
import { structured, type LoginToolResult, type RegisterTool } from "./context.js";

const UNAVAILABLE_MESSAGE =
  "Interactive browser login is not available in this environment. " +
  "Ask the student to run `npx @m2gas/colzes login` in a terminal, then try again.";

export const registerLogin: RegisterTool = (server, { session, login }) => {
  let pendingLogin: Promise<LoginToolResult> | undefined;

  server.registerTool(
    "login",
    {
      title: "Sign in to UPCommons",
      description:
        "Open a temporary browser window so the student can sign in to UPCommons via UPC SSO (with 2FA) " +
        "and read restricted Exams. Colzes never sees the student's password and keeps only the UPCommons " +
        "session token (ADR 0001). Returns immediately if already logged in unless force is true.",
      inputSchema: {
        force: z
          .boolean()
          .optional()
          .describe("true: open the browser to sign in again even when a valid UPCommons session already exists."),
      },
      outputSchema: {
        logged_in: z.boolean().describe("Whether a valid UPCommons session is active now."),
        already_logged_in: z.boolean().describe("true when a valid session was already active and no browser was opened."),
        expires_at: z.string().nullable().describe("When the active session expires (ISO 8601), or null when not logged in."),
        message: z.string().describe("Summary of the outcome, or fallback instructions if login could not complete."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ force }) => {
      const before = session.status();
      if (before.logged_in && !force) {
        return structured({
          logged_in: true,
          already_logged_in: true,
          expires_at: before.expires_at,
          message: before.expires_at
            ? `Already logged in to UPCommons (session expires at ${before.expires_at}).`
            : "Already logged in to UPCommons.",
        });
      }

      if (!login) {
        return structured({
          logged_in: false,
          already_logged_in: false,
          expires_at: null,
          message: UNAVAILABLE_MESSAGE,
        });
      }

      const isOwner = !pendingLogin;
      if (isOwner) {
        pendingLogin = (async () => await login())();
      }
      try {
        const result = await pendingLogin!;
        session.refresh();
        const after = session.status();
        if (result.logged_in) {
          return structured({
            logged_in: true,
            already_logged_in: false,
            expires_at: after.logged_in ? after.expires_at : result.expires_at,
            message: result.message,
          });
        }
        return structured({
          logged_in: false,
          already_logged_in: false,
          expires_at: null,
          message: ensureCliFallback(result.message),
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return structured({
          logged_in: false,
          already_logged_in: false,
          expires_at: null,
          message: ensureCliFallback(detail),
        });
      } finally {
        if (isOwner) pendingLogin = undefined;
      }
    },
  );
};

function ensureCliFallback(message: string): string {
  const trimmed = message.trim();
  if (/npx @m2gas\/colzes login/.test(trimmed)) return trimmed;
  return trimmed
    ? `${trimmed} Ask the student to run \`npx @m2gas/colzes login\` in a terminal, then try again.`
    : UNAVAILABLE_MESSAGE;
}
