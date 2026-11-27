import { z } from "zod";
import { structured, type RegisterTool } from "./context.js";

const SubjectSchema = z.object({
  code: z.string().describe("Official UPC Subject code, e.g. 240016. Use it with the other tools."),
  name: z.string().describe("Subject name as published in UPCommons."),
  degree_plans: z.array(z.string()).describe("Degree Plans this Subject's Exams are tagged with."),
  schools: z.array(z.string()).describe("Schools this Subject's Exams are tagged with."),
  exam_count: z.number().int().describe("Number of Exams available for this Subject."),
});

export const registerFindSubjects: RegisterTool = (server, { store }) => {
  server.registerTool(
    "find_subjects",
    {
      title: "Find Subjects",
      description:
        "Find UPC Subjects (assignatures) that have past Exams in UPCommons, by name or by official code. " +
        "Name matching is case-insensitive and matches any part of the name. " +
        "The same course under a new code in a later plan is a different Subject, so a name search can return " +
        "several Subjects with similar names: use their Degree Plans to tell them apart, or ask the student.",
      inputSchema: {
        query: z.string().trim().min(1).describe('Subject name (or part of it), e.g. "física", or an official code, e.g. "240016".'),
      },
      outputSchema: {
        subjects: z.array(SubjectSchema).describe("Matching Subjects; an exact code match comes first. Empty if none match."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ query }) => structured({ subjects: store.findSubjects({ query }) }),
  );
};
