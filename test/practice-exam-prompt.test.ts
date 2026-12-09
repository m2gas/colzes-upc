import { describe, expect, it } from "vitest";
import {
  practiceExamText as renderPracticeExamText,
  type PracticeExamInput,
} from "../src/prompts/practice-exam-text.js";
import { buildSeedFrom, startColzes, useUpcommonsStub } from "./support/harness.js";

async function colzes(options: { loggedIn?: boolean } = {}) {
  const stub = await useUpcommonsStub();
  const { seedPath } = await buildSeedFrom(stub);
  const sessionToken = options.loggedIn ? stub.issueToken() : undefined;
  return { stub, colzes: await startColzes({ stub, seedPath, sessionToken }) };
}

async function promptText(args: Record<string, string>, options: { loggedIn?: boolean } = {}) {
  const { colzes: c } = await colzes(options);
  const { messages } = await c.client.getPrompt({ name: "practice_exam", arguments: args });
  expect(messages).toHaveLength(1);
  expect(messages[0]!.role).toBe("user");
  const content = messages[0]!.content;
  if (content.type !== "text") throw new Error(`expected text, got ${content.type}`);
  return content.text;
}

describe("practice_exam prompt", () => {
  it("is offered to the student with Subject, topics, length, count, solutions and format arguments", async () => {
    const { colzes: c } = await colzes();
    const { prompts } = await c.client.listPrompts();
    const prompt = prompts.find((p) => p.name === "practice_exam");

    expect(prompt?.title).toBe("Practice Exam");
    expect(prompt?.description).toMatch(/Practice Exam/);
    expect(prompt?.arguments?.map((a) => [a.name, a.required ?? false])).toEqual([
      ["subject", true],
      ["topics", false],
      ["length", false],
      ["count", false],
      ["solutions", false],
      ["format", false],
    ]);
    const solutionsArg = prompt?.arguments?.find((a) => a.name === "solutions");
    expect(solutionsArg?.description).toMatch(/on-demand/);
  });

  it("carries the student's choices into the instructions", async () => {
    const text = await promptText({
      subject: "Física I",
      topics: "cinemàtica, dinàmica del sòlid rígid",
      length: "4 problems, about 2 hours",
      solutions: "yes",
    });

    expect(text).toContain("Física I");
    expect(text).toContain("cinemàtica, dinàmica del sòlid rígid");
    expect(text).toContain("4 problems, about 2 hours");
    expect(text).toMatch(/worked solution/i);
  });

  it("steers HTML mode through the 2-turn fast path with Markdown, source_indices and on-demand solutions by default", async () => {
    const { colzes: c } = await colzes();
    const { messages } = await c.client.getPrompt({ name: "practice_exam", arguments: { subject: "240016" } });
    const text = (messages[0]!.content as { text: string }).text;
    const { tools } = await c.client.listTools();
    const offered = new Set(tools.map((t) => t.name));

    expect(offered).toContain("save_practice_exam");
    expect(text).toContain("prepare_practice_exam");
    expect(text).toContain("save_practice_exam");
    expect(text).toContain("add_practice_exam_solutions");
    expect(text).toMatch(/2–3 recent Exams/);
    expect(text).toMatch(/Markdown/);
    expect(text).toMatch(/`body`/);
    expect(text).toMatch(/\$…\$/);
    expect(text).toMatch(/\$\$…\$\$/);
    expect(text).toMatch(/top-level `source_exam_ids`/);
    expect(text).toMatch(/1-based `source_indices`/);
    expect(text).toMatch(/<svg>` \(≤15 primitives\)/);
    expect(text).toMatch(/Omit `directory` unless you already know/);
    expect(text).toMatch(/add_practice_exam_solutions\(exam_handle/);
    expect(text).toMatch(/telegraphic worked solutions/);
    expect(text).toMatch(/verified once/);
    expect(text).toMatch(/Don't write the HTML file yourself/);
    expect(text).toMatch(/opens it in my browser/);
    expect(text).toMatch(/If opened is false/);
    expect(text).toMatch(/full path/);
    expect(text).toMatch(/compose the Practice Exam yourself/i);
    for (const kind of ["Final", "Partial", "Resit", "Quiz"]) expect(text).toContain(kind);
    expect(text).not.toMatch(/katex/i);
    expect(text).not.toMatch(/\.tex\b/);
    expect(text).not.toMatch(/\.md\b/);
    expect(text).not.toMatch(/current folder as directory/i);
  });

  it("supports all three solution modes: on-demand (default), yes (inline), and no", async () => {
    const defaultText = await promptText({ subject: "Física I" });
    expect(await promptText({ subject: "Física I", solutions: "" })).toBe(defaultText);
    expect(await promptText({ subject: "Física I", solutions: "on-demand" })).toBe(defaultText);
    expect(await promptText({ subject: "Física I", solutions: "later" })).toBe(defaultText);
    expect(defaultText).toMatch(/Solutions: on demand/);
    expect(defaultText).toMatch(/Leave `solution` out so the Practice Exam opens right away/);
    expect(defaultText).toContain("add_practice_exam_solutions");
    expect(defaultText).not.toContain("solutions_on_demand: false");
    expect(defaultText).not.toMatch(/separate section after all the questions/i);

    const yesText = await promptText({ subject: "Física I", solutions: "yes" });
    for (const word of ["YES", "sí", "si", "true", "inline"]) {
      expect(await promptText({ subject: "Física I", solutions: word })).toBe(yesText);
    }
    expect(yesText).toMatch(/telegraphic worked solution for every question/i);
    expect(yesText).toMatch(/Markdown `solution` field/);
    expect(yesText).toMatch(/shows it collapsed/);
    expect(yesText).not.toContain("add_practice_exam_solutions");
    expect(yesText).not.toMatch(/separate section after all the questions/i);

    const noText = await promptText({ subject: "Física I", solutions: "no" });
    for (const word of ["NO", "sense", "sin", "false", "0"]) {
      expect(await promptText({ subject: "Física I", solutions: word })).toBe(noText);
    }
    expect(noText).toMatch(/do not include solutions/i);
    expect(noText).toContain("solutions_on_demand: false");
    expect(noText).not.toMatch(/worked solution/i);
    expect(noText).not.toContain("add_practice_exam_solutions");
    expect(noText).not.toMatch(/shows it collapsed/);
    expect(noText).toMatch(/every topic/i);
    expect(noText).toMatch(/a typical Final/i);
  });

  it("keeps boolean solutions backwards-compatible on PracticeExamInput", () => {
    const base: Omit<PracticeExamInput, "solutions"> = {
      subject: "Física I",
      format: "html",
      count: 1,
      studentDefault: { state: "unset", school: null, degree_plan: null, missing: [] },
    };
    expect(renderPracticeExamText({ ...base, solutions: true })).toBe(
      renderPracticeExamText({ ...base, solutions: "yes" }),
    );
    expect(renderPracticeExamText({ ...base, solutions: false })).toBe(
      renderPracticeExamText({ ...base, solutions: "no" }),
    );
    expect(renderPracticeExamText({ ...base, solutions: "on-demand" })).not.toContain("UPCommons session:");
  });

  it("injects session status so logged-out prompts guide calling login or running npx @m2gas/colzes login", async () => {
    const loggedOut = await promptText({ subject: "Física I" }, { loggedIn: false });
    expect(loggedOut).toMatch(/UPCommons session: not logged in/);
    expect(loggedOut).toMatch(/call the `login` tool directly/);
    expect(loggedOut).toMatch(/npx @m2gas\/colzes login/);

    const loggedIn = await promptText({ subject: "Física I" }, { loggedIn: true });
    expect(loggedIn).toMatch(/UPCommons session: active\./);
    expect(loggedIn).not.toMatch(/UPCommons session: not logged in/);
  });

  it("omits topic-search instructions when topics is unset, and includes Catalan/Spanish/English search when set", async () => {
    const wholeSubject = await promptText({ subject: "Física I" });
    expect(wholeSubject).not.toContain("search_exams");
    expect(wholeSubject).not.toMatch(/Catalan, Spanish and English/);

    const narrow = await promptText({ subject: "Física I", topics: "cinemàtica" });
    expect(narrow).toContain("search_exams");
    expect(narrow).toContain("get_exam");
    expect(narrow).toMatch(/Catalan, Spanish and English/);
    expect(narrow).toMatch(/Pass `topics` to prepare_practice_exam/);
  });

  it("removes status and sync_subject temptations across all modes", async () => {
    const cases: Record<string, string>[] = [
      { subject: "Física I" },
      { subject: "Física I", topics: "cinemàtica", solutions: "yes" },
      { subject: "Física I", format: "pdf", solutions: "yes" },
      { subject: "Física I", format: "markdown", solutions: "no" },
    ];
    for (const args of cases) {
      const text = await promptText(args);
      expect(text).not.toContain("sync_subject");
      expect(text).not.toMatch(/\bstatus\b/);
    }
  });

  it("emits separate-solutions section and inline citations only for pdf and markdown, never for html", async () => {
    const htmlYes = await promptText({ subject: "Física I", solutions: "yes", format: "html" });
    expect(htmlYes).not.toMatch(/separate section after all the questions/i);
    expect(htmlYes).not.toMatch(/After each question, name the Exam/i);
    expect(htmlYes).toMatch(/don't write inline citations or a source list into the questions/i);

    const pdfYes = await promptText({ subject: "Física I", solutions: "yes", format: "pdf" });
    expect(pdfYes).toMatch(/separate section after all the questions/i);
    expect(pdfYes).toMatch(/After each question, name the Exam/i);
    expect(pdfYes).toMatch(/solutions starting on a new page/);

    const pdfOnDemand = await promptText({ subject: "Física I", format: "pdf" });
    expect(pdfOnDemand).not.toMatch(/separate section after all the questions/i);
    expect(pdfOnDemand).not.toMatch(/solutions starting on a new page/);
    expect(pdfOnDemand).toMatch(/After each question, name the Exam/i);

    const mdYes = await promptText({ subject: "Física I", solutions: "yes", format: "markdown" });
    expect(mdYes).toMatch(/separate section after all the questions/i);
    expect(mdYes).toMatch(/After each question, name the Exam/i);
    expect(mdYes).not.toContain("save_practice_exam");
    expect(mdYes).not.toContain("add_practice_exam_solutions");
  });

  it("typesets a PDF with LaTeX on request, falling back to HTML without a TeX engine", async () => {
    for (const format of ["pdf", "PDF", "latex"]) {
      const text = await promptText({ subject: "Física I", format });
      expect(text).toMatch(/practice-exam-<subject code>-<YYYY-MM-DD>\.tex/);
      expect(text).toMatch(/tectonic/);
      expect(text).toMatch(/pdflatex/);
      expect(text).toMatch(/\\href/);
      // No TeX engine, or the compile fails: still a file the student can open.
      expect(text).toMatch(/deliver it as HTML instead/);
      expect(text).toMatch(/save_practice_exam/);
    }
  });

  it("writes Markdown only when the student asks for it", async () => {
    const text = await promptText({ subject: "Física I", format: "md" });
    expect(text).toMatch(/practice-exam-<subject code>-<YYYY-MM-DD>\.md/);
    expect(text).not.toMatch(/save_practice_exam/);
    expect(text).not.toMatch(/add_practice_exam_solutions/);
    expect(await promptText({ subject: "Física I", format: "markdown" })).toBe(text);
  });

  it("falls back to HTML for a format it doesn't know", async () => {
    const unknown = await promptText({ subject: "Física I", format: "docx" });
    expect(unknown).toBe(await promptText({ subject: "Física I" }));
    expect(await promptText({ subject: "Física I", format: "web" })).toBe(unknown);
  });

  it("builds one Practice Exam by default, in one file", async () => {
    const text = await promptText({ subject: "Física I" });
    expect(text).toMatch(/^Build a Practice Exam for me/);
    expect(text).toMatch(/How many: one Practice Exam\./);
    expect(text).toMatch(/Call save_practice_exam once/);
    expect(text).not.toContain("-<n>");
  });

  it("builds several distinct Practice Exams on request, reading 6–8 recent Exams and writing one numbered file each", async () => {
    const text = await promptText({ subject: "Física I", count: "3" });
    expect(text).toMatch(/^Build 3 Practice Exams for me/);
    expect(text).toMatch(/3 distinct Practice Exams/);
    expect(text).toMatch(/6–8 recent Exams/);
    expect(text).toMatch(/Don't reuse a question across them/);
    expect(text).toMatch(/difficulty[^\n]*comparable/);
    expect(text).toMatch(/can't support that many[^\n]*tell me why/);
    expect(text).toMatch(/Call save_practice_exam 3 times, once per Practice Exam/);
    expect(text).toMatch(/every file's full path/);

    const pdf = await promptText({ subject: "Física I", count: "2", format: "pdf" });
    expect(pdf).toMatch(/practice-exam-<subject code>-<YYYY-MM-DD>-<n>\.tex` \(one per Practice Exam, n = 1 to 2\)/);
    const md = await promptText({ subject: "Física I", count: "2", format: "md" });
    expect(md).toMatch(/one Markdown file per Practice Exam, named `practice-exam-<subject code>-<YYYY-MM-DD>-<n>\.md`/);
  });

  it("reads the count leniently and caps it", async () => {
    const three = await promptText({ subject: "Física I", count: "3" });
    for (const count of ["three", "tres", "3 exams", " 3 "]) {
      expect(await promptText({ subject: "Física I", count })).toBe(three);
    }
    const one = await promptText({ subject: "Física I" });
    for (const count of ["", "0", "-2", "a few"]) {
      expect(await promptText({ subject: "Física I", count })).toBe(one);
    }
    expect(await promptText({ subject: "Física I", count: "50" })).toMatch(/^Build 5 Practice Exams/);
  });

  it("makes no UPCommons requests", async () => {
    const { stub, colzes: c } = await colzes();
    const before = (["discover", "content", "auth", "unknown"] as const).map((k) => stub.requestsOf(k).length);
    await c.client.getPrompt({ name: "practice_exam", arguments: { subject: "Física I", solutions: "yes" } });
    expect((["discover", "content", "auth", "unknown"] as const).map((k) => stub.requestsOf(k).length)).toEqual(before);
  });
});
