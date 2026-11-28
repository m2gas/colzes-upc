import { z } from "zod";
import { applicable } from "../student-default.js";
import { structured, type RegisterTool } from "./context.js";

const DegreePlanSchema = z.object({
  name: z.string().describe("Exact Degree Plan name, e.g. \"GRAU EN ENGINYERIA EN TECNOLOGIES INDUSTRIALS (Pla 2022)\"."),
  exam_count: z.number().int().describe("Number of Exams tagged with this Degree Plan."),
});

export const registerListDegreePlans: RegisterTool = (server, { store }) => {
  server.registerTool(
    "list_degree_plans",
    {
      title: "List Degree Plans",
      description:
        "List the Degree Plans (a degree in a specific plan version) that have past Exams in UPCommons, with Exam counts. " +
        'Use it to match what the student says ("I\'m in GETI 2022") to an exact Degree Plan name, then pass that name ' +
        "as degree_plan to find_subjects. The same degree usually has several plan versions; ask the student if unsure. " +
        "Without school, it lists only the student's default School's (see set_default) and says so in note; " +
        "use_default: false lists every School's.",
      inputSchema: {
        school: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('Only count Exams tagged with this School: its acronym, e.g. "ETSEIB", or part of its name.'),
        use_default: z.boolean().optional().describe("false: ignore the student's default School for this call."),
      },
      outputSchema: {
        degree_plans: z.array(DegreePlanSchema).describe("Degree Plans sorted by name. Empty if none match."),
        note: z.string().optional().describe("Present when the student's default School was applied."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ school, use_default }) => {
      const own = school === undefined && use_default !== false ? applicable(store.studentDefault()).school : undefined;
      if (own === undefined) return structured({ degree_plans: store.listDegreePlans({ school }) });
      return structured({
        degree_plans: store.listDegreePlans({ school: { exact: own } }),
        note: `Only the student's default School, ${own}. Pass school, or use_default: false for every School.`,
      });
    },
  );
};
