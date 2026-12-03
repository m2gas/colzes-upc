import { z } from "zod";
import type { Store } from "../store/store.js";
import { foldForSearch, matchName, NameMatch } from "../store/search-text.js";
import { applicable, DefaultFields, describeDefault } from "../student-default.js";
import { structured, type RegisterTool } from "./context.js";

type Outcome = { saved: boolean; message: string; school_options?: string[]; degree_plan_options?: string[] };

export const registerSetDefault: RegisterTool = (server, { store }) => {
  server.registerTool(
    "set_default",
    {
      title: "Set the default School and Degree Plan",
      description:
        "Remember the student's School and Degree Plan on this computer, so find_subjects uses them from now on without asking. " +
        "Call it once, on first use, with only what the student said, confirmed or chose: the subject_code of the Subject they " +
        "chose is enough when it has exactly one School and one Degree Plan; otherwise ask once and pass theirs. Never guess. " +
        "Don't call it again for a later Subject. To change the default when the student asks, pass both school and " +
        "degree_plan; to remove it (or if they'd rather have none), clear: true. If saved is false, nothing changed: see message and the options.",
      inputSchema: {
        subject_code: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe("The Subject the student chose. Fills in a School or Degree Plan you don't pass, if it has exactly one."),
        school: z.string().trim().min(1).optional().describe('The student\'s School: acronym, e.g. "ETSEIB", or (part of) its name.'),
        degree_plan: z
          .string()
          .trim()
          .min(1)
          .optional()
          .describe('The student\'s Degree Plan: its name, shorthand like "GETI 2022" or "MEI", or part of it, e.g. "GRAU EN ENGINYERIA FÍSICA (Pla 2011)".'),
        clear: z.boolean().optional().describe("true: forget the default and stop asking for one."),
      },
      outputSchema: {
        saved: z.boolean(),
        message: z.string(),
        default: z.object(DefaultFields).describe("The default now stored."),
        school_options: z.array(z.string()).optional().describe("Schools to choose from."),
        degree_plan_options: z.array(z.string()).optional().describe("Degree Plans to choose from."),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async (args) => {
      const outcome = decide(store, args);
      return structured({ ...outcome, default: describeDefault(store.studentDefault()) });
    },
  );
};

function decide(
  store: Store,
  args: { subject_code?: string; school?: string; degree_plan?: string; clear?: boolean },
): Outcome {
  const refuse = (message: string, options: Partial<Outcome> = {}): Outcome => ({ saved: false, message, ...options });
  if (args.clear) {
    if (args.subject_code ?? args.school ?? args.degree_plan) return refuse("Pass clear alone, or the new default, not both.");
    store.setStudentDefault(null);
    return { saved: true, message: "Default cleared." };
  }
  if (!args.subject_code && !args.school && !args.degree_plan) {
    return refuse("Pass the subject_code the student chose, or their school and degree_plan, or clear: true.");
  }

  // Only both names, as the student asks for them, replace a choice the student already made.
  const now = store.studentDefault();
  const { school: ownSchool, degreePlan: ownPlan } = applicable(now);
  const chosen = now.state === "cleared" || ownSchool !== undefined || ownPlan !== undefined;
  if (chosen && !(args.school && args.degree_plan)) {
    return refuse(
      now.state === "cleared"
        ? "The student cleared their default. If they ask for one again, pass both school and degree_plan."
        : "There is already a default, and a Subject doesn't change it. If the student asks to change it, pass both school and degree_plan.",
    );
  }

  let tags: { schools: string[]; degree_plans: string[] } | undefined;
  if (args.subject_code) {
    tags = store.subjectTags(args.subject_code);
    if (!tags) return refuse(`No Subject with code "${args.subject_code}". Use find_subjects to look up its code.`);
  }

  const schools = args.school ? pick(store.listSchools(), args.school) : (tags?.schools ?? []);
  const school = schools.length === 1 ? schools[0] : undefined;
  const plans = args.degree_plan
    ? pick(store.listDegreePlans(school === undefined ? {} : { school: { exact: school } }).map((p) => p.name), args.degree_plan)
    : (tags?.degree_plans ?? []);
  const plan = plans.length === 1 ? plans[0] : undefined;

  if (school !== undefined && plan !== undefined) {
    // Holds already when the plan was picked from the School's; a Subject's plan may not.
    const taught = store.listDegreePlans({ school: { exact: school } }).map((p) => p.name);
    if (!taught.includes(plan)) {
      return refuse(`No Exam is tagged with both ${school} and ${plan}.`, { degree_plan_options: taught });
    }
    store.setStudentDefault({ school, degree_plan: plan });
    return { saved: true, message: `Saved. Tell the student their default is ${school}, ${plan}, and that they can change or clear it.` };
  }

  const wanted = [school === undefined && "School", plan === undefined && "Degree Plan"].filter(Boolean).join(" and ");
  return refuse(`Not saved: the ${wanted} isn't clear. Ask the student once, then pass it exactly as in the options.`, {
    ...(school === undefined ? { school_options: schools.length ? schools : store.listSchools() } : {}),
    // Without a School, every Degree Plan would be hundreds of names: ask for the School first.
    ...(plan === undefined && (plans.length || school !== undefined)
      ? { degree_plan_options: plans.length ? plans : store.listDegreePlans({ school: { exact: school! } }).map((p) => p.name) }
      : {}),
  });
}

/** The names a student's words mean: the exact name, else acronym / shorthand matches, else fragment matches. */
function pick(names: string[], words: string): string[] {
  const folded = foldForSearch(words);
  const exact = names.filter((n) => foldForSearch(n) === folded);
  if (exact.length) return exact;
  const scored = names.map((name) => ({ name, match: matchName(name, words) })).filter((x) => x.match !== NameMatch.None);
  const acronym = scored.filter((x) => x.match === NameMatch.Acronym);
  return (acronym.length ? acronym : scored).map((x) => x.name);
}
