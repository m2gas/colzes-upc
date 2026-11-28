import { z } from "zod";
import type { StudentDefault } from "./store/store.js";

/** The student's default School and Degree Plan (ticket 15) as tools and the prompt use and word it. */

/** The names the index still has: the filter to apply. Both undefined when there is nothing to apply. */
export function applicable(stored: StudentDefault): { school?: string; degreePlan?: string } {
  const usable = (name: string | null) => (name !== null && !stored.missing.includes(name) ? name : undefined);
  return { school: usable(stored.school), degreePlan: usable(stored.degree_plan) };
}

/** Reports stored names the index no longer has; undefined when there are none. */
export function missingNote(stored: StudentDefault): string | undefined {
  if (stored.missing.length === 0) return undefined;
  return `The stored default ${stored.missing.map((n) => `"${n}"`).join(" and ")} is no longer in the index and is ignored.`;
}

export const SET_DEFAULT_HINT =
  "No default School and Degree Plan in use yet. Once the student has chosen a Subject, call set_default with its code; " +
  "if it has several Schools or Degree Plans, ask the student once which are theirs and pass those too " +
  "(clear: true if they'd rather have none).";

export const DefaultFields = {
  state: z
    .enum(["unset", "set", "cleared"])
    .describe("unset: not known yet; set: applied to find_subjects and list_degree_plans; cleared: the student wants none, don't ask."),
  school: z.string().nullable(),
  degree_plan: z.string().nullable(),
  message: z.string().describe("The default in words, including stored names the index no longer has."),
};

export function describeDefault(stored: StudentDefault) {
  const { school, degreePlan } = applicable(stored);
  const message =
    stored.state === "unset"
      ? SET_DEFAULT_HINT
      : stored.state === "cleared"
        ? "No default: the student wants none."
        : [
            missingNote(stored),
            school !== undefined || degreePlan !== undefined
              ? `Default: ${[school, degreePlan].filter(Boolean).join(", ")}.`
              : SET_DEFAULT_HINT,
          ]
            .filter(Boolean)
            .join(" ");
  return { state: stored.state, school: stored.school, degree_plan: stored.degree_plan, message };
}
