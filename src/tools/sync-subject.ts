import { z } from "zod";
import { syncSubject } from "../exams/sync.js";
import { structured, type RegisterTool } from "./context.js";

const OutcomeSchema = z.object({
  exam_id: z.string(),
  title: z.string().describe("The Exam's original title in UPCommons."),
  access: z.enum(["open", "restricted"]),
  outcome: z
    .enum(["downloaded", "skipped", "failed"])
    .describe("downloaded: now on this machine; skipped: already downloaded, or needs a login; failed: see message."),
  reason: z
    .enum(["already_cached", "needs_login", "no_pdf", "upcommons"])
    .nullable()
    .describe(
      "Why it was skipped or failed. needs_login: restricted and there's no valid session (not a failure; " +
        "see login_message). no_pdf: UPCommons has no PDF for it. upcommons: UPCommons errored or was unreachable.",
    ),
  message: z.string().nullable(),
});

/** `sync_subject`: downloads a whole Subject's Exams for offline study. */
export const registerSyncSubject: RegisterTool = (server, { store, reader, session }) => {
  server.registerTool(
    "sync_subject",
    {
      title: "Download a Subject's Exams",
      description:
        "Download every Exam of one Subject (get its code from find_subjects) to this machine, so the student can " +
        "study offline and search_exams can search their text. Exams already downloaded are skipped. Colzes " +
        "downloads one file at a time at about 2 requests per second to be polite to UPCommons, so a Subject with " +
        "many Exams takes minutes; progress is reported when the client asks for it. Restricted Exams need the " +
        "student's UPCommons session: without one they're skipped as needs_login (not failures) and login_message " +
        "says what to do (call the `login` tool or ask the student to run `npx @m2gas/colzes login`, then sync again). To read just a few Exams, use get_exam instead.",
      inputSchema: {
        subject_code: z.string().trim().min(1).describe('The Subject\'s official code, e.g. "240016".'),
      },
      outputSchema: {
        subject: z.object({ code: z.string(), name: z.string() }),
        downloaded: z.number().int().describe("Exams downloaded by this call."),
        skipped: z.number().int().describe("Exams not downloaded: already on this machine, or needing a login."),
        failed: z.number().int().describe("Exams that couldn't be downloaded; each has a message. Syncing again retries them."),
        skipped_needing_login: z.number().int().describe("Of the skipped, restricted Exams that need `npx @m2gas/colzes login`."),
        login_message: z
          .string()
          .nullable()
          .describe("When restricted Exams were skipped: why, and what the student should do. Null otherwise."),
        exams: z.array(OutcomeSchema).describe("Every Exam of the Subject, newest first, with what happened to it."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ subject_code }, extra) => {
      const progressToken = extra._meta?.progressToken;
      const result = await syncSubject(
        subject_code,
        { store, reader, session },
        {
          signal: extra.signal,
          onProgress:
            progressToken === undefined
              ? undefined
              : (done, total, exam) =>
                  extra.sendNotification({
                    method: "notifications/progress",
                    params: { progressToken, progress: done, total, message: `${exam.outcome}: ${exam.title}` },
                  }),
        },
      );
      if (!result) {
        return {
          isError: true,
          content: [{ type: "text" as const, text: `No Subject with code "${subject_code}". Use find_subjects to look up its code.` }],
        };
      }
      return structured({ ...result });
    },
  );
};
