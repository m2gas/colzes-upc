import { z } from "zod";
import { DefaultFields, describeDefault } from "../student-default.js";
import { structured, type RegisterTool } from "./context.js";

const TopUpSchema = z.object({
  state: z
    .enum(["running", "succeeded", "failed", "skipped"])
    .describe("running: still checking UPCommons; failed: UPCommons unreachable, the index is as of last_sync_at."),
  started_at: z.string(),
  finished_at: z.string().nullable(),
  exams_added: z.number().int().nullable().describe("New Exams this check added."),
  message: z.string().nullable(),
});

const IndexSchema = z.object({
  exams_indexed: z.number().int().describe("Exams Colzes knows about (metadata, searchable without a session)."),
  exams_cached: z.number().int().describe("Exams whose content is downloaded on this machine."),
  newest_exam_added_at: z.string().nullable().describe("When the newest indexed Exam was added to UPCommons."),
  seed_loaded_at: z.string().nullable().describe("When the index shipped with Colzes was loaded on this machine."),
  last_sync_at: z
    .string()
    .nullable()
    .describe("Last time Colzes successfully checked UPCommons for new Exams; null if it never could."),
  top_up: TopUpSchema.nullable().describe("The most recent check for new Exams (runs on every start)."),
});

const SessionSchema = z.object({
  logged_in: z.boolean().describe("Whether restricted Exams can be read now. Open-access Exams, search and listing never need it."),
  expires_at: z
    .string()
    .nullable()
    .describe("When the session expires (or expired). Colzes renews it automatically while running; null when there is none."),
  message: z.string().nullable().describe("When not logged in: why, and what the student should do (use the `login` tool or run `npx @m2gas/colzes login`)."),
});

export const registerStatus: RegisterTool = (server, { store, session }) => {
  server.registerTool(
    "status",
    {
      title: "Colzes status",
      description:
        "How fresh Colzes' Exam index is: how many Exams are indexed and cached, and when Colzes last checked " +
        "UPCommons for new Exams (it does so on every start). Also whether the student is logged in to UPCommons " +
        "(needed to read restricted Exams) and when the session expires, and the student's default School and Degree Plan. Call it to warn the student before relying " +
        "on recent Exams or before reading restricted ones.",
      inputSchema: {},
      // Grouped by area so later fields (e.g. the student's session) sit alongside `index`.
      outputSchema: { index: IndexSchema, session: SessionSchema, default: z.object(DefaultFields) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => structured({ index: store.indexStatus(), session: session.status(), default: describeDefault(store.studentDefault()) }),
  );
};
