import type { RegisterTool } from "./context.js";
import { registerFindSubjects } from "./find-subjects.js";
import { registerGetExam } from "./get-exam.js";

/** Every tool the server exposes. New tool: add a file in this folder and one line here. */
export const TOOLS: RegisterTool[] = [registerFindSubjects, registerGetExam];
