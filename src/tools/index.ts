import type { RegisterTool } from "./context.js";
import { registerAddPracticeExamSolutions } from "./add-practice-exam-solutions.js";
import { registerFindSubjects } from "./find-subjects.js";
import { registerGetExam } from "./get-exam.js";
import { registerListDegreePlans } from "./list-degree-plans.js";
import { registerListExams } from "./list-exams.js";
import { registerLogin } from "./login.js";
import { registerPreparePracticeExam } from "./prepare-practice-exam.js";
import { registerSavePracticeExam } from "./save-practice-exam.js";
import { registerSearchExams } from "./search-exams.js";
import { registerSetDefault } from "./set-default.js";
import { registerStatus } from "./status.js";
import { registerSyncSubject } from "./sync-subject.js";

/** Every tool the server exposes. New tool: add a file in this folder and one line here. */
export const TOOLS: RegisterTool[] = [
  registerPreparePracticeExam,
  registerFindSubjects,
  registerListDegreePlans,
  registerListExams,
  registerSearchExams,
  registerGetExam,
  registerSyncSubject,
  registerSavePracticeExam,
  registerAddPracticeExamSolutions,
  registerLogin,
  registerSetDefault,
  registerStatus,
];
